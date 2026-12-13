import { sourceAttribution } from '../../services/extensions'
import { mangaActivity, downloadJobs } from '../../services/manga-downloads'
import { isBridgeSource } from '../../../shared/utils/tachiyomi'
import { withChapterDownloads } from '../../services/tachiyomi/chapters'
import { libraryMangaDirectory, savedMangaDirectory } from '~/server/services/library-manga-chapters'
import { baiduSettings } from '~/server/services/baidu-sync'
import prisma from '~/server/lib/prisma'
import { repairMangaMetadata } from '~/server/services/manga-repair'

export default defineEventHandler(async (event) => {
  const manga = await prisma.novel.findUnique({ where: { slug: getRouterParam(event, 'slug')! }, include: {
    mangaPages: { orderBy: { position: 'asc' }, select: { id: true, position: true, sourcePageId: true, downloadStatus: true, thumbnailUrl: true, downloadedAt: true, updatedAt: true } },
    scrapeJobs: downloadJobs, syncSchedule: true,
    libraryEntries: { include: { library: true } }
  } })
  if (!manga || manga.mediaType !== 'MANGA') throw createError({ statusCode: 404, statusMessage: 'Manga not found' })
  const repair = repairMangaMetadata(manga)
  if (repair) event.waitUntil(repair)
  let tags: string[] = []
  try { tags = JSON.parse(manga.tagsJson || '[]') } catch { /* Legacy metadata. */ }
  const [{ cdn }, directory, attribution] = await Promise.all([baiduSettings(), savedMangaDirectory(manga), sourceAttribution(manga.sourceSite)])
  const restore = !directory && manga.sourceSite !== 'archive' && (!manga.mangaPages.length || ['manhwa18', 'mangadex'].includes(manga.sourceSite))
  if (restore) event.waitUntil(libraryMangaDirectory(manga, true))
  const deferredChapters = isBridgeSource(manga.sourceSite)
  if (deferredChapters && manga.coverUrl) manga.coverUrl = '/api/novels/' + manga.id + '/cover'
  if (cdn && !deferredChapters) {
    if (manga.coverUrl) manga.coverUrl = `/api/novels/${manga.id}/cover`
    for (const page of manga.mangaPages) {
      if (page.thumbnailUrl) page.thumbnailUrl = `/api/manga/stream/${manga.sourceSite}/${encodeURIComponent(manga.sourceNovelId)}/${page.position}?thumbnail=1`
    }
  }
  const mangaChapters = deferredChapters ? withChapterDownloads(directory?.mangaChapters || [], manga.mangaPages) : directory?.mangaChapters
  const { scrapeJobs, ...details } = manga
  return { ...details, ...attribution, activity: mangaActivity(scrapeJobs), directoryPending: restore, directoryPages: directory?.pages, mangaChapters, deferredChapters, cdn, tags, repairPending: Boolean(repair) }
})
