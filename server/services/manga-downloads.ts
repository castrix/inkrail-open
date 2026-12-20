import { basename, dirname, relative, resolve } from 'node:path'
import { createError } from 'h3'
import type { Novel } from '@prisma/client'
import { inside, unsafe, removeManagedDownloads } from './download-files'
import { storedMediaReference } from './archive-files'
import { dataRoot, novelDirectory } from './storage'
import { deferredJobChapter, deferredPageParts, mangaJobScope, reservedDownloadStates } from './manga-job-scope'

export const downloadJobs = {
  where: { type: { in: ['DOWNLOAD_MANGA', 'DOWNLOAD_TORRENT'] }, status: { in: reservedDownloadStates } },
  select: { type: true, status: true, payload: true }
}
type DownloadJob = { type?: string, status: string, payload: string | null }

export function mangaActivity(jobs: DownloadJob[]) {
  const reserved = jobs.filter(job => reservedDownloadStates.includes(job.status))
  const active = reserved.filter(job => ['PENDING','RUNNING','CANCEL_REQUESTED'].includes(job.status))
  const chapterStates: Record<string, string> = {}
  let unscoped = false
  for (const job of reserved) {
    const chapter = job.type !== 'DOWNLOAD_TORRENT' && deferredJobChapter(job.payload)
    if (!chapter) unscoped = true
    else chapterStates[chapter] = job.status
  }
  return {
    busy: active.length > 0, paused: active.length === 0 && reserved.length > 0,
    chapters: active.map(j => deferredJobChapter(j.payload)).filter(Boolean),
    chapterStates, unscoped
  }
}

// Old canceled downloads and cloud imports may have unfinished page records
// without any worker. A page status alone does not reserve a download.
export function mangaPageStates<T extends { id?: string, sourcePageId: string, downloadStatus: string }>(pages: T[], jobs: DownloadJob[]) {
  const waiting = (page: T) => page.downloadStatus === 'PENDING' || page.downloadStatus === 'DOWNLOADING'
  if (!pages.some(waiting)) return pages
  const scope = mangaJobScope(jobs.filter(job => reservedDownloadStates.includes(job.status)))
  return pages.map(page => waiting(page) && !scope.owns(page) ? { ...page, downloadStatus: 'NOT_DOWNLOADED' } : page)
}

type SavedTitle = Pick<Novel, 'id' | 'slug' | 'sourceSite' | 'sourceNovelId'> & { mediaType?: string }
type Scope = { all: true } | { sourcePageIds: string[] }
export function managedDownloadPath(novel: SavedTitle, stored: string, wholeTitle: boolean) {
  const { path, archived } = storedMediaReference(stored)
  if (archived) {
    if (!wholeTitle || novel.sourceSite !== 'ehentai') throw unsafe()
    const root = resolve(dataRoot(), 'torrents')
    if (!inside(root, path) || !/^[a-f0-9]{40,64}[\\/]/i.test(relative(root, path)) ||
        !/\.(zip|cbz|7z|cb7|rar|cbr|tar)$/i.test(path)) throw unsafe()
  } else {
    const folder = resolve(novelDirectory(novel), 'pages')
    const file = novel.mediaType === 'REELS' ? /^\d{6,}\.mp4$/i : /^\d{6,}\.(?:jpe?g|png|webp|gif|avif)$/i
    if (!inside(resolve(dataRoot(), 'library'), folder) || relative(folder, dirname(path)) || !file.test(basename(path))) throw unsafe()
  }
  return path
}
const busy = () => createError({ statusCode: 409, statusMessage: 'A download is active for this title. Wait until it finishes before deleting pages.' })

// Never accept a client-supplied path. Move only managed download files aside
// and restore them if a database change fails. Keep page references, bookmarks,
// schedules and reading positions so the reader can fall back to streaming.
export async function deleteMangaDownloads(novelId: string, scope: Scope) {
  const whole = 'all' in scope
  return removeManagedDownloads(async (tx, stage) => {
    const novel = await tx.novel.findUnique({ where: { id: novelId }, select: {
      id: true, slug: true, sourceSite: true, sourceNovelId: true, mediaType: true, coverPath: true, scrapeJobs: downloadJobs
    } })
    if (!novel || !['MANGA', 'REELS'].includes(novel.mediaType)) throw createError({ statusCode: 404, statusMessage: 'Title not found' })
    if (novel.sourceSite === 'archive') throw unsafe()
    if (novel.sourceSite === 'ehentai' && !whole) throw createError({ statusCode: 409, statusMessage: 'Delete the complete torrent download together.' })
    if (novel.scrapeJobs.length) {
      // Only chapter jobs have independently addressable scopes.
      // A whole-title or ambiguous selection must retain the original lock.
      if (whole) throw busy()
      const activity = mangaActivity(novel.scrapeJobs)
      if (activity.unscoped || scope.sourcePageIds.some(id => {
        const chapter = deferredPageParts(id)?.[1]
        return !chapter || activity.chapterStates[chapter]
      })) throw busy()
    }
    const selection = { novelId, ...(!whole ? { sourcePageId: { in: scope.sourcePageIds } } : {}) }
    // Also release fileless rows left by an earlier interrupted download.
    // They don't count as removed files and must not disable a later retry.
    await tx.mangaPage.updateMany({
      where: { ...selection, imagePath: null, downloadStatus: { in: ['PENDING', 'DOWNLOADING'] } },
      data: { downloadStatus: 'NOT_DOWNLOADED', error: null }
    })
    const where = { ...selection, downloadStatus: 'COMPLETED' }
    const pages = await tx.mangaPage.findMany({ where, select: { id: true, imagePath: true } })
    if (!pages.length) return 0
    const paths = new Set(pages.flatMap(p => p.imagePath ? [managedDownloadPath(novel, p.imagePath, whole)] : []))
    const updates = await tx.mangaPage.updateMany({
      where, data: { downloadStatus: 'NOT_DOWNLOADED', imagePath: null, downloadedAt: null, error: null }
    })
    if (updates.count !== pages.length) throw busy()
    if (novel.coverPath && paths.has(storedMediaReference(novel.coverPath).path)) {
      await tx.novel.update({ where: { id: novel.id }, data: { coverPath: null } })
    }
    const shared = new Set<string>()
    if (novel.sourceSite === 'ehentai') {
      const others = await tx.mangaPage.findMany({
        where: { novelId: { not: novel.id }, imagePath: { startsWith: 'archive:' } },
        distinct: ['imagePath'], select: { imagePath: true }
      })
      for (const row of others) if (row.imagePath) shared.add(storedMediaReference(row.imagePath).path)
    }
    for (const path of shared) paths.delete(path)
    await stage(paths)
    return pages.length
  })
}
