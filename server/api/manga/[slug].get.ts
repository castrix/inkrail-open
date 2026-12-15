import { sourceAttribution } from '../../services/extensions'
import { mangaActivity, mangaPageStates, downloadJobs } from '../../services/manga-downloads'
import { isBridgeSource } from '../../../shared/utils/tachiyomi'
import { withChapterDownloads } from '../../services/tachiyomi/chapters'
import { libraryMangaDirectory, savedMangaDirectory } from '~/server/services/library-manga-chapters'
import { baiduSettings } from '~/server/services/baidu-sync'
import prisma from '~/server/lib/prisma'
import { currentMount } from '~/server/services/cloud-setup-state'
import { repairMangaMetadata } from '~/server/services/manga-repair'

export default defineEventHandler(async (event) => {
  const manga = await prisma.novel.findUnique({ where: { slug: getRouterParam(event, 'slug')! }, include: {
    scrapeJobs: downloadJobs, syncSchedule: true,
    libraryEntries: { include: { library: true } }
  } })
  if (!manga || manga.mediaType !== 'MANGA') throw createError({ statusCode: 404, statusMessage: 'Manga not found' })
  const restored = !!currentMount()
  const repair = !restored && repairMangaMetadata(manga)
  if (repair) event.waitUntil(repair)
  let tags: string[] = []
  try { tags = JSON.parse(manga.tagsJson || '[]') } catch { /* Legacy metadata. */ }
  const [{ cdn, provider }, directory, attribution] = await Promise.all([baiduSettings(), savedMangaDirectory(manga), sourceAttribution(manga.sourceSite)])
  const deferredChapters = isBridgeSource(manga.sourceSite) || directory?.deferredChapters === true
  // A chapter list needs stable IDs for resume/delete, counts and unfinished
  // states. Avoid sending a second copy of every completed page and its URLs.
  const compact = deferredChapters && Boolean(directory?.mangaChapters?.length) && getQuery(event).compact === '1'
  const where = { novelId: manga.id }
  const states = compact ? await prisma.mangaPage.findMany({
    where, select: { sourcePageId: true, downloadStatus: true }
  }) : null
  const pages = states ? [] : await prisma.mangaPage.findMany({
    where, orderBy: { position: 'asc' },
    select: { id: true, position: true, sourcePageId: true, downloadStatus: true, thumbnailUrl: true, downloadedAt: true, updatedAt: true }
  })
  const restore = !restored && !directory && manga.sourceSite !== 'archive' && (!pages.length || ['manhwa18', 'mangadex'].includes(manga.sourceSite))
  if (restore) event.waitUntil(libraryMangaDirectory(manga, true))
  if (deferredChapters && manga.coverUrl) manga.coverUrl = '/api/novels/' + manga.id + '/cover'
  if (cdn && !deferredChapters) {
    if (manga.coverUrl) manga.coverUrl = `/api/novels/${manga.id}/cover`
    for (const page of pages) {
      if (page.thumbnailUrl) page.thumbnailUrl = `/api/manga/stream/${manga.sourceSite}/${encodeURIComponent(manga.sourceNovelId)}/${page.position}?thumbnail=1`
    }
  }
  const mangaChapters = deferredChapters ? withChapterDownloads(directory?.mangaChapters || [], states || pages) : directory?.mangaChapters
  const mangaPages = states ? states.filter(page => page.downloadStatus !== 'COMPLETED') : pages
  const { scrapeJobs, ...details } = manga
  return { ...details, mangaAvailability: !pages.length ? directory?.mangaAvailability : undefined, mangaPages: mangaPageStates(mangaPages, scrapeJobs), ...attribution, activity: mangaActivity(scrapeJobs), directoryPending: restore, directoryPages: states ? [] : directory?.pages, mangaChapters, deferredChapters, cdn, provider, tags, repairPending: Boolean(repair) }
})
