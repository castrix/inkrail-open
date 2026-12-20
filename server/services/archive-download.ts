import { beginJob, checkCancellation, finishCancellation, withCancellation } from './job-cancellation'
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import prisma from '../lib/prisma'
import { dataRoot, writeAtomic } from './storage'
import { archiveImagePath, imageEntry, listArchiveImages, MAX_MEDIA, storedMediaReference } from './archive-files'
import { readerMedia } from '../../shared/utils/reader-media'
import { canonicalArchiveUrl, socialArchivePlatform, FILESTER_HOSTS } from '../../shared/utils/archive-links'
import { threadPayload } from './forum-collection'
import { processThreadArchive } from './forum-download'
import { setArchiveBackupExcluded } from './archive-backup-policy'
import { downloadSocialArchive } from './archive-social-download'
import { withArchiveImportedSession } from './archive-social-session'

export { canonicalArchiveUrl, socialArchivePlatform }

const MAX_DOWNLOAD = 10 * 1024 * 1024 * 1024
export function publicAddress(address: string) {
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number)
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127))
  }
  if (isIP(address) === 6) return /^[23]/.test(address) && !address.toLowerCase().startsWith('2001:db8:')
  return false
}

function timedSignal(signal: AbortSignal | null | undefined, timeout: number) {
  const deadline = AbortSignal.timeout(timeout)
  return signal ? AbortSignal.any([signal, deadline]) : deadline
}

async function remoteFetch(input: string, init: RequestInit = {}) {
  let url = new URL(input)
  for (let redirects = 0; redirects < 6; redirects++) {
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('Invalid archive download destination')
    const addresses = await lookup(url.hostname, { all: true })
    if (!addresses.length || addresses.some(item => !publicAddress(item.address))) throw new Error('Archive URLs must point to a public internet server')
    const response = await fetch(url, { ...init, redirect: 'manual', signal: timedSignal(init.signal, 30 * 60_000) })
    if (![301, 302, 303, 307, 308].includes(response.status)) return response
    const location = response.headers.get('location'); await response.body?.cancel()
    if (!location) throw new Error('Invalid download redirect')
    url = new URL(location, url)
    init = { headers: init.headers, signal:init.signal }
  }
  throw new Error('Too many download redirects')
}

export async function resolveArchiveDownload(url: string, signal?: AbortSignal) {
  const source = new URL(canonicalArchiveUrl(url))
  if (!FILESTER_HOSTS.includes(source.hostname)) return { url: source.href, name: decodeURIComponent(source.pathname.split('/').pop()!) }
  const response = await remoteFetch(`${source.origin}/v2/api/public/download`, { signal, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file_slug: source.pathname.split('/').pop() }) })
  if (!response.ok) throw new Error(`Filester could not generate a download link (HTTP ${response.status})`)
  const token = await response.json() as { file: string, token: string, server?: string, name: string }
  if (!token.file || !token.token || !token.name) throw new Error('Filester returned an incomplete download link')
  const download = new URL(`/v2/${encodeURIComponent(token.file)}`, token.server || 'https://cn1.filester.me')
  download.searchParams.set('token', token.token); download.searchParams.set('download', 'true'); download.searchParams.set('n', token.name)
  return { url: download.href, name: token.name }
}

export async function queueArchiveDownload(input: string, libraryId?: string, offlineOnly = false) {
  const url = canonicalArchiveUrl(input)
  if (libraryId && !await prisma.library.findUnique({ where: { id: libraryId } })) throw new Error('Library not found')
  // A transaction makes repeated pastes reuse the active download.
  return prisma.$transaction(async tx => {
    const jobs = await tx.scrapeJob.findMany({ where: { type: 'DOWNLOAD_ARCHIVE' } })
    const existing = jobs.find(job => {
      try { return JSON.parse(job.payload || '{}').url === url && ['PENDING', 'RUNNING', 'CANCEL_REQUESTED', 'COMPLETED'].includes(job.status) } catch { return false }
    })
    if (existing) return existing
    return tx.scrapeJob.create({ data: { type: 'DOWNLOAD_ARCHIVE', payload: JSON.stringify({ url, libraryId, ...(offlineOnly ? { offlineOnly } : {}) }), total: 0 } })
  })
}

export async function processArchiveDownloadJob(jobId: string) {
  const job = await beginJob(jobId)
  if (!job) return
  const payload = JSON.parse(job.payload!) as { url: string, libraryId?: string, offlineOnly?: boolean }
  const directory = resolve(dataRoot(), 'archives'); await mkdir(directory, { recursive: true })
  try {
    const thread=threadPayload(job.payload)
    if(thread)return await processThreadArchive(jobId,thread,directory)
    const { download, standalone, path } = await withCancellation(jobId, async signal => {
      const social = socialArchivePlatform(new URL(payload.url))
      const extracted = social ? await withArchiveImportedSession(social, cookieFile => downloadSocialArchive({
        url: canonicalArchiveUrl(payload.url), platform: social, jobId, directory, signal, cookieFile,
        beforePublish: path => {
          if (payload.offlineOnly === true) setArchiveBackupExcluded('archives/' + basename(path), true)
        }
      })) : null
      const download = extracted ? { url: '', name: extracted.name } : await resolveArchiveDownload(payload.url, signal)
      const standalone = readerMedia(download.name)
      const path = extracted?.path || resolve(directory, `${jobId}${standalone ? '.' + download.name.split('.').pop()!.toLowerCase() : '.archive'}`), partial = `${path}.part`
      const maximum = standalone ? (standalone.mediaType === 'image' ? 64 * 1024 * 1024 : MAX_MEDIA) : MAX_DOWNLOAD
      if (!social && payload.offlineOnly === true) setArchiveBackupExcluded('archives/' + basename(path), true)
      if (!extracted && !await stat(path).then(() => true, () => false)) {
        const offset = await stat(partial).then(file => file.size, () => 0)
        const etag = await readFile(`${partial}.etag`, 'utf8').catch(() => '')
        const response = await remoteFetch(download.url, { signal, headers: offset && etag ? { Range: `bytes=${offset}-`, 'If-Range': etag, 'Accept-Encoding': 'identity' } : { 'Accept-Encoding': 'identity' } })
        if (!response.ok || !response.body) throw new Error(`Archive download failed (HTTP ${response.status})`)
        const range = response.headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/)
        const resumed = response.status === 206 && !!range && Number(range[1]) === offset
        if (response.status === 206 && !resumed) { await response.body.cancel(); throw new Error('Server returned an invalid download range') }
        const length = Number(response.headers.get('content-length') || 0)
        let progress = resumed ? offset : 0
        const total = range ? Number(range[3]) : length
        if (total > maximum) { await response.body.cancel(); throw new Error('File exceeds the supported download size limit') }
        await writeAtomic(`${partial}.etag`, response.headers.get('etag') || response.headers.get('last-modified') || '')
        const file = await open(partial, resumed ? 'a' : 'w'); let lastUpdate = 0
        try {
          await prisma.scrapeJob.update({ where: { id: jobId }, data: { progress: Math.floor(progress / 1024), total: Math.ceil(total / 1024) } })
          for await (const chunk of response.body as any) {
            signal.throwIfAborted()
            const buffer = Buffer.from(chunk); let written = 0
            while (written < buffer.length) written += (await file.write(buffer, written, buffer.length - written)).bytesWritten
            progress += buffer.length
            if (progress > maximum) throw new Error('File exceeds the supported download size limit')
            if (Date.now() - lastUpdate > 1000) { await prisma.scrapeJob.update({ where: { id: jobId }, data: { progress: Math.floor(progress / 1024), total: Math.ceil(total / 1024) } }); lastUpdate = Date.now() }
          }
        } finally { await file.close() }
        if (total && progress !== total) throw new Error('Download was interrupted before the archive was complete')
        await rename(partial, path)
        await prisma.scrapeJob.update({ where: { id: jobId }, data: { progress: Math.ceil(progress / 1024), total: Math.ceil((total || progress) / 1024) } })
      }
      return { download, standalone, path }
    })
    await checkCancellation(jobId)
    const entries = standalone ? [{ name: download.name, size: (await stat(path)).size }] : await listArchiveImages(path)
    const identity = createHash('sha256').update(payload.url).digest('hex')
    const novel = await prisma.$transaction(async tx => {
      const library = payload.libraryId ? await tx.library.findUniqueOrThrow({ where: { id: payload.libraryId } }) : await tx.library.upsert({ where: { name: 'ZIP Library' }, create: { name: 'ZIP Library', isPrivate: true }, update: {} })
      const novel = await tx.novel.upsert({ where: { sourceSite_sourceNovelId: { sourceSite: 'archive', sourceNovelId: identity } },
        create: { slug: `archive-${identity.slice(0, 24)}`, sourceSite: 'archive', sourceNovelId: identity, sourceUrl: payload.url, indexUrl: payload.url, titleOriginal: download.name.replace(/\.(zip|cbz|7z|cb7|rar|cbr|tar)$/i, ''), mediaType: 'MANGA', sourceLanguage: 'und', tagsJson: '[]' }, update: {} })
      await tx.mangaPage.deleteMany({ where: { novelId: novel.id } })
      await tx.mangaPage.createMany({ data: entries.map((entry, index) => ({ novelId: novel.id, sourcePageId: entry.name, sourceUrl: payload.url, position: index + 1, imagePath: standalone ? path : archiveImagePath(path, entry.name), downloadStatus: 'COMPLETED', downloadedAt: new Date() })) })
      const cover = entries.find(entry => imageEntry(entry.name)) || entries.find(entry => readerMedia(entry.name)?.mediaType === 'video')
      await tx.novel.update({ where: { id: novel.id }, data: { coverPath: cover ? (standalone ? path : archiveImagePath(path, cover.name)) : null, wordCountLabel: `${entries.length} items`, sourceStatus: 'COMPLETED', lastScrapedAt: new Date() } })
      await tx.libraryNovel.upsert({ where: { libraryId_novelId: { libraryId: library.id, novelId: novel.id } }, create: { libraryId: library.id, novelId: novel.id }, update: {} })
      await tx.scrapeJob.update({ where: { id: jobId, status:'RUNNING' }, data: { novelId: novel.id, status: 'COMPLETED', completedAt: new Date(), error: null } })
      return novel
    }, { timeout: 60_000 })
    return novel
  } catch (error) {
    if (await finishCancellation(jobId)) return
    await prisma.scrapeJob.updateMany({ where: { id: jobId, status:'RUNNING' }, data: { status: 'FAILED', error: error instanceof Error ? error.message : 'Archive download failed', completedAt: new Date() } })
    throw error
  }
}

export async function reindexArchiveCollection() {
  // Only legacy single-file books can be rebuilt from their first archive.
  // Thread collections may own several ZIPs and standalone media together.
  const novels = await prisma.novel.findMany({ where: { sourceSite: 'archive', NOT: { sourceNovelId:{startsWith:'forum:'} } }, include: { mangaPages: { take: 1 } } })
  const results: Array<{ slug: string, items?: number, error?: string }> = []
  for (const novel of novels) {
    const stored = novel.mangaPages[0]?.imagePath
    if (!stored?.startsWith('archive:')) continue
    try {
      const { path } = storedMediaReference(stored), entries = await listArchiveImages(path)
      await prisma.$transaction(async tx => {
        await tx.mangaPage.deleteMany({ where: { novelId: novel.id, sourcePageId: { notIn: entries.map(entry => entry.name) } } })
        for (const [index, entry] of entries.entries()) await tx.mangaPage.upsert({ where: { novelId_sourcePageId: { novelId: novel.id, sourcePageId: entry.name } },
          create: { novelId: novel.id, sourcePageId: entry.name, sourceUrl: novel.sourceUrl, position: index + 1, imagePath: archiveImagePath(path, entry.name), downloadStatus: 'COMPLETED', downloadedAt: new Date() }, update: { position: index + 1 } })
        const cover = entries.find(entry => imageEntry(entry.name)) || entries.find(entry => readerMedia(entry.name)?.mediaType === 'video')
        await tx.novel.update({ where: { id: novel.id }, data: { coverPath: cover ? archiveImagePath(path, cover.name) : null, wordCountLabel: `${entries.length} items` } })
      }, { timeout: 60_000 })
      results.push({ slug: novel.slug, items: entries.length })
    } catch (error) { results.push({ slug: novel.slug, error: error instanceof Error ? error.message : String(error) }) }
  }
  return results
}
