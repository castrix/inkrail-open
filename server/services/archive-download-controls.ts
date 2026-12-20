import { lstat, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename, relative, resolve, sep } from 'node:path'
import { createError } from 'h3'
import type { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'
import { readerMedia } from '../../shared/utils/reader-media'
import { threadItemName, threadMember, threadOrigin } from '../../shared/utils/thread-archive'
import { archiveBackupPaths } from './archive-backup-policy'
import { extractedMediaPath, thumbnailPath } from './archive-cache-paths'
import { storedMediaReference } from './archive-files'
import { removeManagedDownloads, unsafe } from './download-files'
import { dataRoot } from './storage'
import { r2Client, r2Configured, R2Error } from './r2-client'
import { r2ObjectKey } from './r2-key'
import { threadPayload } from './forum-collection'

type Tx = Prisma.TransactionClient
type FileGroup = { path: string; packed: boolean; pages: { id: string; sourcePageId: string; imagePath: string | null; downloadStatus: string }[] }
const changed = () => createError({ statusCode: 409, statusMessage: 'This collection changed. Refresh and select the download again.' })

async function physicalFiles(db: Tx, id: string) {
  const title = await db.novel.findUnique({ where: { id }, select: {
    titleOriginal: true, sourceNovelId: true, sourceSite: true, mediaType: true,
    mangaPages: { orderBy: { position: 'asc' }, select: { id: true, sourcePageId: true, imagePath: true, downloadStatus: true } }
  } })
  if (!title || title.sourceSite !== 'archive' || title.mediaType !== 'MANGA')
    throw createError({ statusCode: 404, statusMessage: 'Archive collection not found.' })
  const files = new Map<string, FileGroup>()
  for (const page of title.mangaPages) {
    if (!page.imagePath || page.downloadStatus !== 'COMPLETED') continue
    let m: ReturnType<typeof storedMediaReference>
    try { m = storedMediaReference(page.imagePath) } catch { continue }
    const key = relative(dataRoot(), m.path).split(sep).join('/')
    if (!/^archives\/c[a-z0-9]{24}\.(?:archive|zip|cbz|rar|cbr|7z|cb7|tar|[a-z0-9]{2,5})$/i.test(key) ||
        (!m.archived && !readerMedia(m.path))) continue
    let file = files.get(key)
    if (!file) { file = { path: m.path, packed: m.archived, pages: [] }; files.set(key,file) }
    if (file.packed !== m.archived) throw unsafe()
    file.pages.push(page)
  }
  return { title, files }
}
async function managedPhysical(path: string, key: string) {
  const f = await lstat(path).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e })
  if (!f) return null
  if (!f.isFile() || f.isSymbolicLink() ||
      relative(await realpath(dataRoot()), await realpath(path)).split(sep).join('/') !== key) throw unsafe()
  return f
}
function summary(file: FileGroup, offlineOnly: boolean) {
  const first = file.pages[0]!
  return { pageId: first.id, sourcePageId: first.sourcePageId, count: file.pages.length, packed: file.packed,
    kind: file.packed ? 'archive' : readerMedia(file.path)?.mediaType,
    label: file.packed ? 'Archive package' : basename(threadItemName(first.sourcePageId)), offlineOnly,
    canKeepOffline: offlineOnly || file.packed || readerMedia(file.path)?.mediaType === 'video' }
}
export async function listArchiveDownloads(id: string, storage = false, stream = false) {
  const { title, files } = await physicalFiles(prisma, id)
  const policies = archiveBackupPaths()
  if (!storage) {
    const downloads = []
    for (const [key, file] of files) if (await managedPhysical(file.path,key)) downloads.push(summary(file, policies.has(key)))
    return { downloads, total: title.mangaPages.length }
  }
  const configured = r2Configured()
  const client = configured ? await r2Client().catch(() => null) : null
  const signal = AbortSignal.timeout(3500)
  const downloads = await Promise.all([...files].map(async ([key,file], i) => {
    const local = await managedPhysical(file.path,key)
    let cloud: 'present' | 'missing' | 'different' | 'unknown' | 'not-configured' = configured ? 'unknown' : 'not-configured'
    if (client && i < 12) {
      try {
        const remote = await client.head(r2ObjectKey(key), signal)
        cloud = local && remote.size !== local.size ? 'different' : 'present'
      } catch (e) {
        if (e instanceof R2Error && e.code === 'missing') cloud = 'missing'
      }
    }
    return { ...summary(file, policies.has(key)), local: Boolean(local), cloud, manageable: !stream && Boolean(local) }
  }))
  return { downloads, total: title.mangaPages.length }
}
type Selection = { novelId: string; pageId: string; sourcePageId: string; expectedItems: number; expectedTotal: number }
export async function selectArchiveDownload(db: Tx, input: Selection) {
  const { title, files } = await physicalFiles(db, input.novelId)
  const match = [...files].find(([, f]) => f.pages[0]?.id === input.pageId && f.pages[0]?.sourcePageId === input.sourcePageId)
  if (!match || title.mangaPages.length !== input.expectedTotal || match[1].pages.length !== input.expectedItems) throw changed()
  const [key,file] = match
  const stat = await managedPhysical(file.path,key)
  if (!stat) throw changed()
  return { key, file, stat, title, scope: summary(file, false) }
}
export async function removeNonForumArchiveDownload(input: Selection) {
  return removeManagedDownloads(async (tx, stage) => {
    const { file, stat, title } = await selectArchiveDownload(tx, input)
    if (threadOrigin(title.sourceNovelId) || file.pages.length !== title.mangaPages.length) throw changed()
    const filename = basename(file.path)
    if (await tx.mangaPage.findFirst({ where: { novelId: { not: input.novelId }, imagePath: { contains: filename } }, select: { id: true } }) ||
      await tx.novel.findFirst({ where: { id: { not: input.novelId }, coverPath: { contains: filename } }, select: { id: true } }) ||
      await tx.scrapeJob.findFirst({ where: { novelId: input.novelId, status: { in: ['PENDING','RUNNING','PAUSED','CANCEL_REQUESTED','WAITING_FOR_ACCESS'] } }, select: { id: true } })) throw unsafe()
    const paths = new Set([file.path])
    for (const page of file.pages) {
      if (readerMedia(page.sourcePageId)?.mediaType !== 'video') continue
      const ref = storedMediaReference(page.imagePath!)
      const playable = ref.archived ? extractedMediaPath(page.imagePath!, stat, ref.entry) : ref.path
      const size = ref.archived ? await lstat(playable).catch((e:NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e }) : stat
      if (size) { paths.add(playable); paths.add(thumbnailPath(page.imagePath!, size)) }
    }
    const jobId = basename(filename).split('.')[0]!
    const job = await tx.scrapeJob.findUnique({ where: { id: jobId }, select: { novelId: true, type: true, status: true } })
    if (job && (job.novelId !== input.novelId || job.type !== 'DOWNLOAD_ARCHIVE' || job.status !== 'COMPLETED')) throw unsafe()
    await stage(paths)
    const removed = await tx.mangaPage.deleteMany({ where: { novelId: input.novelId, id: { in: file.pages.map(page => page.id) } } })
    if (removed.count !== file.pages.length) throw changed()
    await tx.novel.update({ where: { id: input.novelId }, data: { coverPath: null, wordCountLabel: '0 items' } })
    await tx.libraryNovel.deleteMany({ where: { novelId: input.novelId } })
    if (job) await tx.scrapeJob.delete({ where: { id: jobId } })
    return file.pages.length
  }).then(result => ({ ...result, remaining: 0 }))
}

async function archiveDeletePlan(db: Tx, novelId: string) {
  const { title, files } = await physicalFiles(db, novelId)
  const total = title.mangaPages.length
  if (!total || [...files.values()].reduce((n, f) => n + f.pages.length, 0) !== total) throw changed()
  const entries = []
  const isForum = Boolean(threadOrigin(title.sourceNovelId))
  const members = new Set<string>()
  for (const [key, file] of files) {
    const stat = await managedPhysical(file.path, key)
    if (!stat) throw changed()
    const member = isForum ? threadMember(file.pages[0]!.sourcePageId) : undefined
    if (isForum) {
      if (!member || members.has(member.file) || member.packed !== file.packed ||
        file.pages.some(page => {
          const other = threadMember(page.sourcePageId)
          return other?.file !== member.file || other?.digest !== member.digest || other?.packed !== member.packed
        })) throw unsafe()
      members.add(member.file)
    }
    entries.push({ key, file, stat, member })
  }
  const revision = createHash('sha256').update(JSON.stringify(entries.map(({key,file,stat}) => [
    key, stat.size, stat.mtimeMs, file.pages.map(page => [page.id, page.sourcePageId, page.imagePath])
  ]))).digest('hex')
  return { title, total, entries, members, revision }
}

export async function archiveBulkDeletePreview(novelId: string) {
  const plan = await archiveDeletePlan(prisma, novelId)
  return { title: plan.title.titleOriginal, revision: plan.revision, items: plan.total, files: plan.entries.length }
}

export async function removeAllArchiveDownloads(novelId: string, revision: string) {
  const result = await removeManagedDownloads(async (tx, stage) => {
    const plan = await archiveDeletePlan(tx, novelId)
    if (plan.revision !== revision) throw changed()
    if (await tx.scrapeJob.findFirst({ where: { novelId, status: { notIn: ['COMPLETED','FAILED','CANCELLED'] } }, select: { id: true } })) throw changed()
    const paths = new Set<string>()
    const ownedJobs = new Set<string>()
    for (const { file, stat, member } of plan.entries) {
      const name = basename(file.path)
      if (await tx.mangaPage.findFirst({ where: { novelId: { not: novelId }, imagePath: { contains: name } }, select: { id: true } }) ||
          await tx.novel.findFirst({ where: { id: { not: novelId }, coverPath: { contains: name } }, select: { id: true } })) throw unsafe()
      const job = await tx.scrapeJob.findUnique({ where: { id: name.split('.')[0]! }, select: { id:true, novelId:true, type:true, status:true, payload:true } })
      if (job) {
        if (job.novelId !== novelId || job.type !== 'DOWNLOAD_ARCHIVE' || job.status !== 'COMPLETED') throw unsafe()
        if (member) {
          const data = threadPayload(job.payload)
          if (data?.threadKey !== plan.title.sourceNovelId || data.forum.file !== member.file) throw unsafe()
        }
        ownedJobs.add(job.id)
      }
      paths.add(file.path)
      for (const page of file.pages) {
        const media = readerMedia(page.sourcePageId)?.mediaType
        if (media !== 'video' && media !== 'audio') continue
        const ref = storedMediaReference(page.imagePath!)
        const playable = ref.archived ? extractedMediaPath(page.imagePath!, stat, ref.entry) : ref.path
        const size = ref.archived ? await lstat(playable).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e }) : stat
        if (size) {
          paths.add(playable)
          if (media === 'video') paths.add(thumbnailPath(page.imagePath!, size))
        }
      }
    }
    if (plan.members.size) {
      const jobs = await tx.scrapeJob.findMany({where:{novelId,type:'DOWNLOAD_ARCHIVE',status:'COMPLETED'},select:{id:true,payload:true}})
      for (const job of jobs) {
        const data = threadPayload(job.payload)
        if (data?.threadKey === plan.title.sourceNovelId && plan.members.has(data.storedFile || data.forum.file)) ownedJobs.add(job.id)
      }
    }
    await stage(paths)
    const removed = await tx.mangaPage.deleteMany({where:{novelId}})
    if (removed.count !== plan.total) throw changed()
    await tx.novel.update({ where: { id: novelId }, data: { coverPath: null, wordCountLabel: '0 items' } })
    await tx.libraryNovel.deleteMany({ where: { novelId } })
    if (ownedJobs.size) await tx.scrapeJob.deleteMany({ where: { novelId, id: { in: [...ownedJobs] } } })
    return removed.count
  })
  return { ...result, remaining: 0 }
}
