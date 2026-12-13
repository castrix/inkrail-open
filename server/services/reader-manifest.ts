import { isBridgeSource } from '../../shared/utils/tachiyomi'
import { invokeSource } from './extensions'
import { withChapterDownloads } from './tachiyomi/chapters'
import { libraryMangaDirectory, savedMangaDirectory } from './library-manga-chapters'
import { baiduSettings } from './baidu-sync'
import prisma from '../lib/prisma'
import { mangaStreamMetadata } from './manga-stream'
import { readerMedia } from '../../shared/utils/reader-media'

function localPageMedia(page: { sourcePageId: string, imagePath: string | null }) {
  return readerMedia(page.imagePath?.startsWith('archive:') ? page.sourcePageId : page.imagePath || '') || { mediaType: 'image' as const, contentType: 'image/jpeg' }
}

type Source = string
export async function readerManifest(identity: { slug: string, chapter?: string } | { sourceSite: Source, sourceNovelId: string, chapter?: string }) {
  const novel = await prisma.novel.findUnique({
    where: 'slug' in identity ? { slug: identity.slug } : { sourceSite_sourceNovelId: { sourceSite: identity.sourceSite, sourceNovelId: identity.sourceNovelId } },
    select: { slug: true, mediaType: true, sourceSite: true, sourceNovelId: true, titleOriginal: true, sourceUrl: true,
      mangaPages: { orderBy: { position: 'asc' }, select: {
        id: true, sourcePageId: true, sourceUrl: true, position: true, imagePath: true, downloadStatus: true, downloadedAt: true, updatedAt: true
      } }
    }
  })
  if ('slug' in identity && (!novel || novel.mediaType !== 'MANGA')) throw createError({ statusCode: 404, statusMessage: 'Manga not found' })
  const sourceSite = ('slug' in identity ? novel!.sourceSite : identity.sourceSite) as Source
  const sourceNovelId = 'slug' in identity ? novel!.sourceNovelId : identity.sourceNovelId
  const base = { slug: novel?.slug, sourceSite, sourceNovelId, defaultReaderMode: 'manga' }
  const { cdn: cloud } = await baiduSettings()
  const delivery = (path?: string | null) => cloud ? (path?.startsWith('archive:') ? '&cloudZip=1' : '&delivery=baidu') : ''
  const directory = !novel ? null : 'slug' in identity ? await libraryMangaDirectory(novel) : await savedMangaDirectory(novel)
  if (isBridgeSource(sourceSite)) {
    // Saved chapter lists and pages remain readable even after uninstall.
    const info = directory && novel
      ? { ...directory, titleOriginal: novel.titleOriginal, sourceUrl: novel.sourceUrl }
      : await mangaStreamMetadata(sourceSite, sourceNovelId)
    const chapters = withChapterDownloads(info.mangaChapters || [], novel?.mangaPages || [])
    const wanted = identity.chapter && identity.chapter !== 'all' ? identity.chapter : chapters[0]?.sourceChapterId
    const chapter = chapters.find(item => item.sourceChapterId === wanted)
    if (!chapter || !wanted) throw createError({ statusCode: 404, statusMessage: 'Chapter unavailable' })
    if (!chapter.sourcePageIds.length) {
      const refs = await invokeSource(sourceSite, 'chapterPages', { id: sourceNovelId, chapter: wanted })
      chapter.sourcePageIds = refs.map((page: { sourcePageId: string }) => page.sourcePageId)
    }
    const localPages = new Map(novel?.mangaPages.map(page => [page.sourcePageId, page]))
    const query = new URLSearchParams({ source: sourceSite, id: sourceNovelId, chapter: wanted })
    return {
      ...base, titleOriginal: info.titleOriginal, sourceUrl: info.sourceUrl,
      activeChapter: wanted, deferredChapters: true, mangaChapters: chapters,
      pages: chapter.sourcePageIds.map((sourcePageId, index) => {
        const local = localPages.get(sourcePageId)
        const archived = local?.downloadStatus === 'COMPLETED' && Boolean(local.imagePath)
        const media = local ? localPageMedia(local) : { mediaType: 'image' as const, contentType: 'image/jpeg' }
        return {
          ...media, sourcePageId, fileName: sourcePageId, position: index + 1, archived, proxied: !archived,
          imageUrl: archived && local
            ? '/api/manga/pages/' + local.id + '/image?v=' + (local.downloadedAt || local.updatedAt).getTime() + delivery(local.imagePath)
            : '/api/browse/page?' + query + '&page=' + (index + 1)
        }
      })
    }
  }
  const metadata = directory && novel
    ? { ...directory, titleOriginal: novel.titleOriginal, sourceUrl: novel.sourceUrl }
    : !('slug' in identity) && identity.chapter ? await mangaStreamMetadata(sourceSite, sourceNovelId) : null
  if (novel?.mangaPages.length && !metadata?.pages?.length && !metadata?.mangaChapters?.length) return {
    ...base, titleOriginal: novel.titleOriginal, sourceUrl: novel.sourceUrl,
    pages: novel.mangaPages.map(page => {
      const archived = page.downloadStatus === 'COMPLETED' && Boolean(page.imagePath)
      const media = localPageMedia(page)
      return { sourcePageId: page.sourcePageId, position: page.position, archived, proxied: !archived, ...media, fileName: page.sourcePageId,
        imageUrl: archived ? `/api/manga/pages/${page.id}/${media.mediaType === 'image' ? 'image' : 'media'}?v=${(page.downloadedAt || page.updatedAt).getTime()}${delivery(page.imagePath)}`
          : `/api/manga/stream/${sourceSite}/${encodeURIComponent(sourceNovelId)}/${page.position}` }
    })
  }
  const remote = metadata || await mangaStreamMetadata(sourceSite, sourceNovelId)
  const localPages = new Map(novel?.mangaPages.map(page => [page.sourcePageId, page]) || [])
  return { ...base, titleOriginal: remote.titleOriginal, sourceUrl: remote.sourceUrl, mangaChapters: remote.mangaChapters,
    pages: remote.pages.map(page => {
      const local = localPages.get(page.sourcePageId)
      const archived = local?.downloadStatus === 'COMPLETED' && Boolean(local.imagePath)
      const media = local ? localPageMedia(local) : { mediaType: 'image' as const, contentType: 'image/jpeg' }
      return { sourcePageId: page.sourcePageId, position: page.position, archived, proxied: !archived, ...media, fileName: page.sourcePageId,
        imageUrl: archived && local ? `/api/manga/pages/${local.id}/${media.mediaType === 'image' ? 'image' : 'media'}?v=${(local.downloadedAt || local.updatedAt).getTime()}${delivery(local.imagePath)}` : `/api/manga/stream/${sourceSite}/${encodeURIComponent(sourceNovelId)}/${page.position}` }
    }) }
}
