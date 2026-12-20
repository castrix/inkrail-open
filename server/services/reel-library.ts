import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createError } from 'h3'
import type { Novel, Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { preferredLibraryForSource } from './libraries'
import { novelDirectory, writeAtomic } from './storage'
import { clipSchema, reelDetail, reelManifest, reelTransfer } from './reel-source'
import { removeManagedDownloads, unsafe } from './download-files'
import { managedDownloadPath } from './manga-downloads'
import { thumbnailPath } from './archive-cache-paths'
import { reservedDownloadStates } from './manga-job-scope'
import { payloadChapterIds } from '../../shared/utils/job-payload'
import type { ReelClip, ReelEntry, ReelState } from '../../shared/utils/reels'

const jobs = {
  where: { type: 'DOWNLOAD_MANGA', status: { in: [...reservedDownloadStates, 'FAILED'] } },
  select: { status: true, payload: true }
}
const shelf = { take: 1, select: { library: { select: { id: true, name: true } } } }
const pageState = { id: true, sourcePageId: true, downloadStatus: true, imagePath: true }
type Job = { status: string; payload: string | null }
type Title = Pick<Novel, 'slug' | 'sourceSite' | 'sourceNovelId'>
type StatePage = { id: string; downloadStatus: string; imagePath: string | null }
function clipPath(title: Title, position: number) {
  return resolve(novelDirectory(title), 'reels', String(position).padStart(6, '0') + '.json')
}
function downloadState(page: StatePage, queued: Job[]): ReelState {
  if (page.downloadStatus === 'COMPLETED' && page.imagePath) return { pageId: page.id, downloaded: true }
  const job = queued.find(row => payloadChapterIds(row.payload)?.includes(page.id))
  if (!job) return { pageId: page.id }
  return { pageId: page.id, job: job.status === 'FAILED' ? 'failed'
    : ['PENDING', 'RUNNING', 'CANCEL_REQUESTED'].includes(job.status) ? 'queued' : 'paused' }
}

export async function withReelLibrary(source: string, clips: ReelClip[]): Promise<ReelEntry[]> {
  if (!clips.length) return []
  const creators = [...new Set(clips.map(clip => clip.username.toLowerCase()))]
  const rows = await prisma.novel.findMany({
    where: { sourceSite: source, mediaType: 'REELS', sourceNovelId: { in: creators } },
    select: { sourceNovelId: true, slug: true, libraryEntries: shelf, scrapeJobs: jobs, mangaPages: {
      where: { sourcePageId: { in: clips.map(clip => clip.id) } }, select: pageState
    } }
  })
  const byCreator = new Map(rows.map(row => [row.sourceNovelId, row]))
  return clips.map(clip => {
    const row = byCreator.get(clip.username.toLowerCase())
    const page = row?.mangaPages.find(p => p.sourcePageId === clip.id)
    return { ...clip, local: {
      ...(row?.libraryEntries.length ? { slug: row.slug, shelf: row.libraryEntries[0]!.library, saved: !!page } : {}),
      ...(page && row ? { slug: row.slug, ...downloadState(page, row.scrapeJobs) } : {})
    } }
  })
}
export async function reelDownloadStates(source: string, ids: string[]) {
  const pages = await prisma.mangaPage.findMany({
    where: { id: { in: ids }, novel: { sourceSite: source, mediaType: 'REELS' } },
    select: { ...pageState, novel: { select: { scrapeJobs: jobs } } }
  })
  return pages.map(page => downloadState(page, page.novel.scrapeJobs))
}

async function queueClip(tx: Prisma.TransactionClient, novelId: string, page: StatePage) {
  if (page.imagePath && page.downloadStatus === 'COMPLETED') return
  const payload = JSON.stringify({ chapterIds: [page.id], reel: true })
  const existing = await tx.scrapeJob.findFirst({
    where: { ...jobs.where, novelId, payload }, select: { id: true, status: true }
  })
  if (existing && !['FAILED', 'PAUSED'].includes(existing.status)) return
  const data = { status: 'PENDING', total: 1, progress: 0, error: null, startedAt: null, completedAt: null }
  if (existing) await tx.scrapeJob.update({ where: { id: existing.id }, data })
  else await tx.scrapeJob.create({ data: { ...data, type: 'DOWNLOAD_MANGA', novelId, payload } })
  await tx.mangaPage.update({ where: { id: page.id }, data: { downloadStatus: 'PENDING', error: null } })
}

async function storeCover(title: Title & { id: string }, clip: ReelClip) {
  const { base64 } = await reelTransfer(title.sourceSite, clip.id, 'poster', 0, 0)
  if (typeof base64 !== 'string' || base64.length > 12 * 1024 * 1024) return
  const sharp = (await import('sharp')).default
  const cover = await sharp(Buffer.from(base64, 'base64'), { limitInputPixels: 48000000 })
    .rotate().resize(480, 720, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer()
  const coverPath = resolve(novelDirectory(title), 'cover.jpg')
  await writeAtomic(coverPath, cover)
  await prisma.novel.updateMany({ where: { id: title.id, coverPath: null }, data: { coverPath } })
}

export async function saveReel(source: string, id: string, download: boolean, libraryId?: string) {
  const { clip, manifest } = await reelDetail(source, id)
  const username = clip.username.toLowerCase()
  const key = { sourceSite: source, sourceNovelId: username }
  const target = libraryId || (await preferredLibraryForSource(source)).id
  const title = await prisma.$transaction(async tx => {
    const existing = await tx.novel.findUnique({
      where: { sourceSite_sourceNovelId: key },
      select: { mediaType: true, tagsJson: true, libraryEntries: shelf, sourceUpdatedAt: true }
    })
    if (existing && existing.mediaType !== 'REELS') throw createError({ statusCode: 409, statusMessage: 'A different title already uses this source ID.' })
    // A new save cannot move an existing creator out of a private shelf.
    const currentShelf = existing?.libraryEntries[0]?.library
    const destination = currentShelf || await tx.library.findUnique({ where: { id: target } })
    if (!destination) throw createError({ statusCode: 404, statusMessage: 'Choose an available library.' })
    const tags: string[] = JSON.parse(existing?.tagsJson || '[]')
    const combined = [...new Map([...tags, ...clip.tags].map(tag => [tag.toLowerCase(), tag])).values()]
    const details = {
      sourceUrl: clip.creatorUrl, indexUrl: clip.creatorUrl, titleOriginal: '@' + clip.username, author: clip.username,
      category: manifest.name, description: clip.bio || undefined, tagsJson: JSON.stringify(combined),
      contentRating: manifest.contentRating, sourceLanguage: manifest.sourceLanguage, lastScrapedAt: new Date(),
      sourceUpdatedAt: new Date(Math.max(existing?.sourceUpdatedAt?.getTime() || 0, clip.createdAt * 1000))
    }
    const slug = 'reels-' + source + '-' + createHash('sha256').update(username).digest('hex').slice(0, 20)
    const creator = await tx.novel.upsert({
      where: { sourceSite_sourceNovelId: key }, update: details,
      create: { ...key, ...details, slug, mediaType: 'REELS' }
    })
    if (!currentShelf) {
      await tx.libraryNovel.create({ data: { novelId: creator.id, libraryId: destination.id } })
      if (libraryId) await tx.sourcePreference.upsert({ where: { sourceSite: source },
        create: { sourceSite: source, lastLibraryId: destination.id }, update: { lastLibraryId: destination.id } })
    }
    const lookup = { novelId: creator.id, sourcePageId: clip.id }
    let page = await tx.mangaPage.findUnique({ where: { novelId_sourcePageId: lookup } })
    if (!page) {
      const last = await tx.mangaPage.aggregate({ where: { novelId: creator.id }, _max: { position: true } })
      page = await tx.mangaPage.create({ data: {
        ...lookup, sourceUrl: clip.url, position: (last._max.position || 0) + 1, downloadStatus: 'NOT_DOWNLOADED'
      } })
    }
    // A small per-clip sidecar preserves the exact tag set and caption even without the extension.
    await writeAtomic(clipPath(creator, page.position), JSON.stringify({ schemaVersion: 1, ...clip }) + '\n')
    if (download) await queueClip(tx, creator.id, page)
    return creator
  }, { timeout: 10000 })
  if (!title.coverPath && clip.hasPoster) await storeCover(title, clip).catch(() => {})
  return (await withReelLibrary(source, [clip]))[0]!.local
}

function collection(slug: string, adult: boolean) {
  return { slug, mediaType: 'REELS', ...(!adult && { contentRating: { not: 'ADULT' } }) }
}
async function readClip(title: Title, row: { position: number; sourcePageId: string }) {
  const clip = clipSchema.parse(JSON.parse(await readFile(clipPath(title, row.position), 'utf8')))
  if (clip.id !== row.sourcePageId || clip.username.toLowerCase() !== title.sourceNovelId) throw new Error('Invalid clip metadata.')
  return clip
}

export async function savedReels(slug: string, page: number, downloaded: boolean, adult: boolean, before?: number) {
  const size = 32
  const title = await prisma.novel.findFirst({
    where: collection(slug, adult),
    select: { sourceSite: true, sourceNovelId: true, slug: true, category: true, author: true,
      libraryEntries: shelf, scrapeJobs: jobs, mangaPages: {
        where: { ...(downloaded && { downloadStatus: 'COMPLETED', imagePath: { not: null } }), ...(before && { position: { lt: before } }) },
        orderBy: { position: 'desc' }, skip: before ? 0 : (page - 1) * size, take: size + 1,
        select: { ...pageState, position: true }
      } }
  })
  if (!title) throw createError({ statusCode: 404, statusMessage: 'This collection is not available.' })
  const shelfInfo = title.libraryEntries[0]?.library
  const clips = await Promise.all(title.mangaPages.slice(0, size).map(async row => {
    const clip = await readClip(title, row)
    return { ...clip, local: { ...downloadState(row, title.scrapeJobs), slug, shelf: shelfInfo, saved: !!shelfInfo } }
  }))
  return { clips, page, hasNext: title.mangaPages.length > size, before: title.mangaPages[size - 1]?.position, related: [] as string[],
    source: title.sourceSite, name: title.category, username: title.author, shelf: shelfInfo }
}

// Resolve opaque page IDs inside the targeted collection, including on retries.
// Never take a path, a username or a source ID from the management request.
export async function manageReels(slug: string, ids: string[], action: 'download' | 'delete-downloads' | 'remove', adult: boolean) {
  const select = async (tx: Prisma.TransactionClient) => {
    const title = await tx.novel.findFirst({
      where: collection(slug, adult),
      select: { id: true, slug: true, sourceSite: true, sourceNovelId: true, mediaType: true, scrapeJobs: jobs,
        mangaPages: { where: { id: { in: ids } }, select: { ...pageState, position: true } } }
    })
    if (!title || title.mangaPages.length !== ids.length) {
      throw createError({ statusCode: 404, statusMessage: 'One or more saved clips are no longer available.' })
    }
    return title
  }
  if (action === 'download') {
    const source = await prisma.novel.findFirst({ where: collection(slug, adult), select: { sourceSite: true } })
    if (!source) throw createError({ statusCode: 404, statusMessage: 'Collection not found.' })
    await reelManifest(source.sourceSite)
    await prisma.$transaction(async tx => {
      const title = await select(tx)
      for (const page of title.mangaPages) await queueClip(tx, title.id, page)
    }, { timeout: 15000 })
    return { states: await reelDownloadStates(source.sourceSite, ids) }
  }
  return removeManagedDownloads(async (tx, stage) => {
    const title = await select(tx)
    const selected = new Set(ids)
    for (const job of title.scrapeJobs) {
      if (job.status === 'FAILED') continue
      const scope = payloadChapterIds(job.payload)
      if (!scope?.length || scope.some(id => selected.has(id))) {
        throw createError({ statusCode: 409, statusMessage: 'Finish or cancel the selected downloads first.' })
      }
    }
    const paths = new Set<string>()
    for (const row of title.mangaPages) {
      if (action === 'remove') paths.add(clipPath(title, row.position))
      if (!row.imagePath) continue
      const video = managedDownloadPath(title, row.imagePath, false)
      const expected = resolve(novelDirectory(title), 'pages', String(row.position).padStart(6, '0') + '.mp4')
      if (video !== expected) throw unsafe()
      paths.add(video)
      const file = await stat(video).catch(error => {
        if (error.code !== 'ENOENT') throw error
        return null
      })
      if (file) paths.add(thumbnailPath(video, file))
    }
    const where = { novelId: title.id, id: { in: ids } }
    if (action === 'delete-downloads') {
      const { count } = await tx.mangaPage.updateMany({
        where: { ...where, imagePath: { not: null } },
        data: { imagePath: null, downloadedAt: null, downloadStatus: 'NOT_DOWNLOADED', error: null }
      })
      await stage(paths)
      return count
    }
    // Keep the creator bookmark. Rebuild its search tags from the surviving clips.
    const { count } = await tx.mangaPage.deleteMany({ where })
    const remaining = await tx.mangaPage.findMany({
      where: { novelId: title.id }, select: { position: true, sourcePageId: true }, orderBy: { position: 'asc' }
    })
    const tags = new Map<string,string>()
    let latest = 0
    for (let i = 0; i < remaining.length; i += 32) {
      const clips = await Promise.all(remaining.slice(i, i + 32).map(row => readClip(title, row)))
      for (const clip of clips) {
        for (const tag of clip.tags) tags.set(tag.toLowerCase(), tag)
        latest = Math.max(latest, clip.createdAt)
      }
    }
    await tx.novel.update({ where: { id: title.id }, data: {
      tagsJson: JSON.stringify([...tags.values()]), sourceUpdatedAt: latest ? new Date(latest * 1000) : null
    } })
    await stage(paths)
    return count
  })
}
