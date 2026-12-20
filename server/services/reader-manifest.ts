import { isBridgeSource } from '../../shared/utils/tachiyomi'
import { nativeChapterPages } from './native-chapter-pages'
import { invokeSource } from './extensions'
import { withChapterDownloads } from './tachiyomi/chapters'
import { libraryMangaDirectory, savedMangaDirectory } from './library-manga-chapters'
import { baiduSettings } from './baidu-sync'
import prisma from '../lib/prisma'
import { mangaStreamMetadata } from './manga-stream'
import { readerMedia, savedPageUrl } from '../../shared/utils/reader-media'
import { deliverySuffix } from '../../shared/utils/delivery'
import { threadItemName } from '../../shared/utils/thread-archive'

function localPageMedia(page: { sourcePageId: string, imagePath: string | null }) {
  return readerMedia(page.imagePath?.startsWith('archive:') ? page.sourcePageId : page.imagePath || '') || { mediaType: 'image' as const, contentType: 'image/jpeg' }
}

// The compound (novelId, sourcePageId) index can seek directly into the
// c<chapter>.p<page> or <chapter>:<page> range. Page numbers are sorted by
// withChapterDownloads, even when a chapter was downloaded out of order.
function savedPages(novelId: string, chapter?: string, native = false) {
  const range = native ? { gte: chapter + ':', lt: chapter + ';' } : { gte: 'c' + chapter + '.p', lt: 'c' + chapter + '.q' }
  return prisma.mangaPage.findMany({
    where: { novelId, ...(chapter ? { sourcePageId: range } : {}) },
    ...(chapter ? {} : { orderBy: { position: 'asc' as const } }),
    select: { id: true, sourcePageId: true, position: true, imagePath: true, downloadStatus: true, downloadedAt: true, updatedAt: true }
  })
}

type Source = string
export async function readerManifest(identity: { slug: string, chapter?: string } | { sourceSite: Source, sourceNovelId: string, chapter?: string }) {
  const novel = await prisma.novel.findUnique({
    where: 'slug' in identity ? { slug: identity.slug } : { sourceSite_sourceNovelId: { sourceSite: identity.sourceSite, sourceNovelId: identity.sourceNovelId } },
    select: { id: true, slug: true, mediaType: true, sourceSite: true, sourceNovelId: true, titleOriginal: true, sourceUrl: true }
  })
  if ('slug' in identity && (!novel || novel.mediaType !== 'MANGA')) throw createError({ statusCode: 404, statusMessage: 'Manga not found' })
  const sourceSite = ('slug' in identity ? novel!.sourceSite : identity.sourceSite) as Source
  const sourceNovelId = 'slug' in identity ? novel!.sourceNovelId : identity.sourceNovelId
  const base = { slug: novel?.slug, sourceSite, sourceNovelId, defaultReaderMode: 'manga' }
  const { cdn, provider } = await baiduSettings()
  const delivery = (path?: string | null) => cdn ? deliverySuffix(provider, !!path?.startsWith('archive:')) : ''
  const directory = !novel ? null : 'slug' in identity ? await libraryMangaDirectory(novel) : await savedMangaDirectory(novel)
  const bridge = isBridgeSource(sourceSite)
  const fromSource = !('slug' in identity)
  const wantedChapter = identity.chapter && identity.chapter !== 'all' ? identity.chapter : undefined
  // A source index may list a new chapter before the next library sync.
  const missing = fromSource && wantedChapter && directory?.mangaChapters?.length &&
    !directory.mangaChapters.some(ch => ch.sourceChapterId === wantedChapter)
  const local = directory && novel && !missing
    ? { ...directory, titleOriginal: novel.titleOriginal, sourceUrl: novel.sourceUrl } : null
  const remoteFirst = !local && (bridge || !novel || (fromSource && !!identity.chapter))
  const saved = novel && !bridge && !local?.deferredChapters && !remoteFirst ? await savedPages(novel.id) : []
  const info = local || (remoteFirst || !saved.length ? await mangaStreamMetadata(sourceSite, sourceNovelId) : null)
  if (info && (bridge || info.deferredChapters)) {
    // Saved chapter lists and pages remain readable even after uninstall.
    const directoryChapters = info.mangaChapters || []
    const wanted = wantedChapter || directoryChapters[0]?.sourceChapterId
    const selected = directoryChapters.find(item => item.sourceChapterId === wanted)
    if (!selected || !wanted) throw createError({ statusCode: 404, statusMessage: 'Chapter unavailable' })
    const saved = novel ? await savedPages(novel.id, wanted, !bridge) : []
    const chapter = withChapterDownloads([selected], saved)[0]!
    // The selector only needs names and IDs. Switching chapters loads a new manifest.
    const chapters = directoryChapters.map(item => item === selected ? chapter : {
      sourceChapterId: item.sourceChapterId, titleOriginal: item.titleOriginal, position: item.position, sourcePageIds: []
    })
    if (!bridge && selected.sourcePageIds.length) {
      // An existing full index may include pages not saved on this machine.
      chapter.sourcePageIds = selected.sourcePageIds
    } else if (!chapter.sourcePageIds.length) {
      const refs = bridge ? await invokeSource(sourceSite, 'chapterPages', { id: sourceNovelId, chapter: wanted })
        : await nativeChapterPages(sourceSite, sourceNovelId, wanted)
      chapter.sourcePageIds = refs.map((page: { sourcePageId: string }) => page.sourcePageId)
    }
    const localPages = new Map(saved.map(page => [page.sourcePageId, page]))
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
            ? savedPageUrl(local) + delivery(local.imagePath)
            : bridge ? '/api/browse/page?' + query + '&page=' + (index + 1)
            : `/api/manga/stream/${sourceSite}/${encodeURIComponent(sourceNovelId)}/${sourcePageId.split(':')[1]}?chapter=${encodeURIComponent(wanted)}`
        }
      })
    }
  }
  const allPages = remoteFirst && novel ? await savedPages(novel.id) : saved
  if (novel && allPages.length && !info?.pages?.length && !info?.mangaChapters?.length) return {
    ...base, titleOriginal: novel.titleOriginal, sourceUrl: novel.sourceUrl,
    pages: allPages.map(page => {
      const archived = page.downloadStatus === 'COMPLETED' && Boolean(page.imagePath)
      const media = localPageMedia(page)
      return { sourcePageId: page.sourcePageId, position: page.position, archived, proxied: !archived, ...media, fileName: threadItemName(page.sourcePageId),
        imageUrl: archived ? savedPageUrl(page, media.mediaType) + delivery(page.imagePath)
          : `/api/manga/stream/${sourceSite}/${encodeURIComponent(sourceNovelId)}/${page.position}` }
    })
  }
  const remote = info || await mangaStreamMetadata(sourceSite, sourceNovelId)
  const localPages = new Map(allPages.map(page => [page.sourcePageId, page]))
  return { ...base, titleOriginal: remote.titleOriginal, sourceUrl: remote.sourceUrl, mangaChapters: remote.mangaChapters,
    pages: remote.pages.map(page => {
      const local = localPages.get(page.sourcePageId)
      const archived = local?.downloadStatus === 'COMPLETED' && Boolean(local.imagePath)
      const media = local ? localPageMedia(local) : { mediaType: 'image' as const, contentType: 'image/jpeg' }
      return { sourcePageId: page.sourcePageId, position: page.position, archived, proxied: !archived, ...media, fileName: page.sourcePageId,
        imageUrl: archived && local ? savedPageUrl(local, media.mediaType) + delivery(local.imagePath) : `/api/manga/stream/${sourceSite}/${encodeURIComponent(sourceNovelId)}/${page.position}` }
    }) }
}
