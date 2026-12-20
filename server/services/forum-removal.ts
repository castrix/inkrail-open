import { lstat } from 'node:fs/promises'
import { basename, dirname, extname, relative, resolve } from 'node:path'
import { createError, isError } from 'h3'
import { threadMember, threadOrigin } from '../../shared/utils/thread-archive'
import { readerMedia } from '../../shared/utils/reader-media'
import { extractedMediaPath, thumbnailPath } from './archive-cache-paths'
import { storedMediaReference } from './archive-files'
import { removeManagedDownloads, unsafe } from './download-files'
import { threadPayload } from './forum-collection'
import { dataRoot } from './storage'

type Selection = {
  novelId: string; pageId: string; sourcePageId: string
  expectedItems: number; expectedTotal: number
}
const stale = () => createError({ statusCode: 409, statusMessage: 'This collection changed. Refresh the thread and choose the file again.' })
function reference(path: string | null) {
  if (!path) throw unsafe()
  try { return storedMediaReference(path) } catch { throw unsafe() }
}
async function localFile(path: string) {
  const file = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (file && !file.isFile()) throw unsafe()
  return file
}

// One download may supply an entire run of tiles. Never edit a packed
// original, or let a stale tile authorize a larger deletion than was shown.
export async function deleteThreadFile(input: Selection, preserveTitle = false) {
  const { novelId, pageId, sourcePageId, expectedItems, expectedTotal } = input
  const result = await removeManagedDownloads(async (tx, stage) => {
    const book = await tx.novel.findUnique({ where: { id: novelId }, select: {
      sourceSite: true, sourceNovelId: true, mediaType: true,
      mangaPages: { orderBy: { position: 'asc' }, select: { id: true, sourcePageId: true, position: true, imagePath: true } }
    } })
    if (!book || book.sourceSite !== 'archive' || book.mediaType !== 'MANGA' || !threadOrigin(book.sourceNovelId))
      throw createError({ statusCode: 404, statusMessage: 'Saved thread not found.' })
    const pages = book.mangaPages
    const selected = pages.find(row => row.id === pageId)
    const item = threadMember(sourcePageId)
    if (!selected || selected.sourcePageId !== sourcePageId || !item || pages.length !== expectedTotal) throw stale()
    const original = reference(selected.imagePath)
    const name = basename(original.path)
    const ext = extname(name)
    const jobId = basename(name, ext)
    if (relative(resolve(dataRoot(), 'archives'), dirname(original.path)) || !/^c[a-z0-9]{24}$/.test(jobId)
        || original.archived !== item.packed || (item.packed ? !/^\.(zip|cbz|rar|cbr|7z|cb7|tar)$/.test(ext)
          : !readerMedia(name) || ext !== extname(sourcePageId))) throw unsafe()

    const group: typeof pages = [], keep: typeof pages = []
    const files = new Set<string>()
    for (const row of pages) {
      const member = threadMember(row.sourcePageId)
      if (!member) throw unsafe()
      if (member.file === item.file) {
        const source = reference(row.imagePath)
        if (member.digest !== item.digest || member.packed !== item.packed || source.archived !== item.packed ||
            relative(original.path, source.path) || row.position !== (group[0]?.position ?? row.position) + group.length) throw unsafe()
        group.push(row)
      } else {
        if (row.imagePath?.toLowerCase().includes(name.toLowerCase())) throw unsafe()
        keep.push(row)
        files.add(member.file)
      }
    }
    if (group.length !== expectedItems || (!item.packed && expectedItems !== 1)) throw stale()
    if (await tx.mangaPage.findFirst({ where: { novelId: { not: novelId }, imagePath: { contains: name } }, select: { id: true } }) ||
        await tx.novel.findFirst({ where: { id: { not: novelId }, coverPath: { contains: name } }, select: { id: true } })) throw unsafe()

    // Jobs can be pruned or absent after a restore. If one still owns this
    // filename, it must refer to this exact download in this exact thread.
    const jobs = await tx.scrapeJob.findMany({ where: { OR: [
      { id: jobId }, { novelId, type: 'DOWNLOAD_ARCHIVE', status: 'COMPLETED' }
    ] }, select: { id: true, novelId: true, type: true, status: true, payload: true, total: true } })
    const owner = jobs.find(job => job.id === jobId)
    const payload = owner && threadPayload(owner.payload)
    if (owner && (owner.novelId !== novelId || owner.status !== 'COMPLETED' || owner.type !== 'DOWNLOAD_ARCHIVE'
        || payload?.threadKey !== book.sourceNovelId || payload.forum.file !== item.file)) throw unsafe()
    const removeJobs = jobs.filter(job => {
      const data = threadPayload(job.payload)
      if (!data || data.threadKey !== book.sourceNovelId) return false
      if (data.storedFile) return data.storedFile === item.file
      if (data.forum.file === item.file) return true
      // Older duplicate jobs lack storedFile. Release only unbacked aliases
      // matching the original's type and transfer size, never another download.
      return !files.has(data.forum.file) && data.forum.kind === payload?.forum.kind && job.total === owner?.total
    }).map(job => job.id)

    const paths = new Set([original.path])
    const file = await localFile(original.path)
    if (file) for (const row of group) {
      const media = readerMedia(row.sourcePageId)?.mediaType
      if (media !== 'video' && media !== 'audio') continue
      const stored = row.imagePath!
      let playable = file
      if (item.packed) {
        const cached = extractedMediaPath(stored, file, reference(stored).entry)
        const extracted = await localFile(cached)
        if (!extracted) continue
        paths.add(cached)
        playable = extracted
      }
      if (media === 'video') paths.add(thumbnailPath(stored, playable))
    }
    await stage(paths)
    if (!keep.length && !preserveTitle) {
      // The empty collection has no reader destination. Its shelf stays.
      await tx.novel.delete({ where: { id: novelId } })
    } else {
      const deleted = await tx.mangaPage.deleteMany({ where: { novelId, sourcePageId: { startsWith: 'post-' + item.file + '-' } } })
      if (deleted.count !== group.length) throw stale()
      await tx.mangaPage.updateMany({ where: { novelId, position: { gt: group.at(-1)!.position } }, data: { position: { decrement: group.length } } })
      const cover = keep.find(row => readerMedia(row.sourcePageId)?.mediaType === 'image')
        || keep.find(row => readerMedia(row.sourcePageId)?.mediaType === 'video')
      await tx.novel.update({ where: { id: novelId }, data: { coverPath: cover?.imagePath || null, wordCountLabel: keep.length + (keep.length === 1 ? ' item' : ' items') } })
      if (!keep.length) await tx.libraryNovel.deleteMany({ where: { novelId } })
      if (removeJobs.length) await tx.scrapeJob.deleteMany({ where: { novelId, id: { in: removeJobs } } })
    }
    return group.length
  }).catch(error => {
    if (isError(error)) throw error
    throw createError({ statusCode: 409, statusMessage: 'Could not delete this download. Close any open copies and try again.' })
  })
  return { ...result, remaining: expectedTotal - result.removed }
}
