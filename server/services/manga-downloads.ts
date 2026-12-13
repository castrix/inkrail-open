import { basename, dirname, relative, resolve } from 'node:path'
import { createError } from 'h3'
import type { Novel } from '@prisma/client'
import { inside, unsafe, removeManagedDownloads } from './download-files'
import { storedMediaReference } from './archive-files'
import { dataRoot, novelDirectory } from './storage'
import { deferredJobChapter } from './tachiyomi/chapters'

export const downloadJobs = {
  where: { type: { in: ['DOWNLOAD_MANGA', 'DOWNLOAD_TORRENT'] }, status: { in: ['PENDING', 'RUNNING', 'WAITING_FOR_ACCESS', 'PAUSED', 'CANCEL_REQUESTED'] } },
  select: { status: true, payload: true }
}
export function mangaActivity(jobs: Array<{ status: string, payload: string | null }>) {
  const active = jobs.filter(j => !['PAUSED','WAITING_FOR_ACCESS'].includes(j.status))
  return {
    busy: active.length > 0, paused: active.length === 0 && jobs.length > 0,
    chapters: active.map(j => deferredJobChapter(j.payload)).filter(Boolean)
  }
}

type SavedTitle = Pick<Novel, 'id' | 'slug' | 'sourceSite' | 'sourceNovelId'>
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
    if (!inside(resolve(dataRoot(), 'library'), folder) || relative(folder, dirname(path)) ||
        !/^\d{6,}\.(?:jpe?g|png|webp|gif|avif)$/i.test(basename(path))) throw unsafe()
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
    if (!novel || novel.mediaType !== 'MANGA') throw createError({ statusCode: 404, statusMessage: 'Manga not found' })
    if (novel.sourceSite === 'archive') throw unsafe()
    if (novel.sourceSite === 'ehentai' && !whole) throw createError({ statusCode: 409, statusMessage: 'Delete the complete torrent download together.' })
    if (novel.scrapeJobs.length) throw busy()
    const where = { novelId, downloadStatus: 'COMPLETED', ...(!whole ? { sourcePageId: { in: scope.sourcePageIds } } : {}) }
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
