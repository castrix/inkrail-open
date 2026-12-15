import { mangaAvailabilitySchema, parseSourcePages } from './manga-pages'
export { parseSourcePages } from './manga-pages'
import { sourceRevision } from './source-revisions'
import { mangaActivity, mangaPageStates, downloadJobs } from './manga-downloads'
import { metadataStatus } from './novel-metadata'
import { withChapterDownloads } from './tachiyomi/chapters'
import { isBridgeSource } from '../../shared/utils/tachiyomi'
import { parseDeferredChapters, parseMangaChapters } from '~/shared/utils/manga-chapters'
import prisma from '~/server/lib/prisma'
import { z } from 'zod'
import { invokeSource, sourceManifest } from './extensions'
import { recentRequests } from './recent-requests'
import { rememberSourceCovers } from './source-cover-cache'
import { cachedSourceSearch, rememberSourceSearch } from './search-cache'
import type { MangaMetadata, NovelMetadata, ParsedIndex } from '~/shared/scraper/types'
const ref = z.string().min(1).max(500)
const url = z.string().url().refine(value => ['http:', 'https:'].includes(new URL(value).protocol))
const nullable = z.string().nullable().default(null)
const metadataSchema = z.object({ sourceNovelId: ref, sourceUrl: url, indexUrl: url, titleOriginal: z.string().min(1), author: nullable, category: nullable, wordCountLabel: nullable, sourceStatus: nullable, description: nullable, coverUrl: url.nullable().default(null), sourceUpdatedAt: z.coerce.date().nullable().default(null) })
export async function fetchSourceMetadata(source: string, id: string, options: { forceRefresh?: boolean; revalidate?: boolean } = {}): Promise<MangaMetadata> {
  const manifest = await sourceManifest(source)
  const revision = sourceRevision(source)
  const metadataKey = `metadata:${source}:${revision}:${id}`
  const forceRefresh = options.forceRefresh === true
  const chapterSource = manifest.mediaType === 'MANGA' && manifest.capabilities?.includes('chapterPages')
  const includePages = manifest.mediaType === 'MANGA' && !isBridgeSource(source) && !chapterSource
  const load = () => invokeSource(source, 'metadata', { id, ...options, ...(includePages ? {includePages:true} : {}) })
  const raw = forceRefresh || isBridgeSource(source) ? await load() : await cachedSourceSearch(metadataKey, load, options.revalidate)
  const metadata = metadataSchema.parse(raw)
  if (metadata.sourceNovelId !== id) throw new Error('Source returned a different item ID')
  const deferredChapters = (isBridgeSource(source) || chapterSource) && raw.deferredChapters === true
  if (chapterSource && !deferredChapters) throw new Error('Expected a deferred chapter directory')
  const pages = manifest.mediaType === 'MANGA' ? parseSourcePages(raw.pages ?? (deferredChapters ? [] : await invokeSource(source, 'pages', { id }))) : []
  if (deferredChapters && pages.length) throw new Error('Deferred chapters must not include pages')
  const result: MangaMetadata = { ...metadata, sourceSite: source, pages, ...(deferredChapters ? { deferredChapters } : {}), mangaChapters: deferredChapters ? parseDeferredChapters(raw.mangaChapters) : manifest.mediaType === 'MANGA' ? parseMangaChapters(raw.mangaChapters, pages) : undefined, tags: z.array(z.string()).parse(raw.tags || []), language: raw.language || manifest.sourceLanguage, publisher: raw.publisher || null, favoriteCount: raw.favoriteCount || null }
  if (manifest.mediaType === 'MANGA' && raw.mangaAvailability && !deferredChapters && !pages.length && !result.mangaChapters?.length) {
    result.mangaAvailability = mangaAvailabilitySchema.parse(raw.mangaAvailability)
  }
  if (forceRefresh && manifest.mediaType === 'MANGA' && (!deferredChapters || result.mangaChapters?.length) && revision === sourceRevision(source)) {
    // Publish a validated directory to both caches. The page refresh can
    // read the new chapters without issuing a second source request.
    recentManga.prime(mangaKey(source, id, manifest.version), result)
    if (!isBridgeSource(source)) rememberSourceSearch(metadataKey, raw)
  }
  return result
}
type Directory = { parsed: ParsedIndex, transport: string }
async function loadDirectory(source: string, id: string): Promise<Directory> {
  const parsed = z.object({ chapters: z.array(z.object({ sourceChapterId: ref, sourceUrl: url, position: z.number().int().positive(), titleOriginal: z.string(), kind: z.enum(['MAIN','EXTRA','ANNOUNCEMENT','UNKNOWN']) })), complete: z.boolean(), expectedCount: z.number().nullable() }).parse(await invokeSource(source, 'chapters', { id }))
  if (!parsed.complete) throw new Error('Source returned an incomplete chapter directory')
  if (new Set(parsed.chapters.map(c => c.sourceChapterId)).size !== parsed.chapters.length) throw new Error('Duplicate chapter IDs')
  return { parsed, transport: 'extension' }
}
// Interactive views and queueing share one validated snapshot. Explicit sync
// always checks the publisher and replaces any older in-flight read.
const recentChapters = recentRequests<Directory>(32, 60_000)
export async function fetchSourceDirectory(source: string, id: string, options: { recent?:boolean, version?:string, requiredIds?:string[] } = {}) {
  const version = options.version ?? (await sourceManifest(source)).version
  const key = JSON.stringify([source, sourceRevision(source), version, id])
  if (options.recent) {
    let loaded = false
    const snapshot = await recentChapters(key, () => {
      loaded = true
      return loadDirectory(source, id)
    })
    // A newer tab may ask for a chapter published since this snapshot.
    if (loaded || !options.requiredIds?.length) return snapshot
    const known = new Set(snapshot.parsed.chapters.map(chapter => chapter.sourceChapterId))
    if (options.requiredIds.every(chapterId => known.has(chapterId))) return snapshot
  }
  const directory = await loadDirectory(source, id)
  recentChapters.prime(key, directory)
  return directory
}
const recentManga = recentRequests<MangaMetadata>(100, 60_000)
const mangaKey = (source: string, id: string, version: string) => JSON.stringify([source, sourceRevision(source), version, id])
export function indexedManga(source: string, id: string, version: string) {
  return recentManga(mangaKey(source, id, version), () => fetchSourceMetadata(source, id))
}

export async function sourceDetails(source: string, id: string, preferLibrary = false, compactIndex = false) {
  const manifest = await sourceManifest(source)
  const novel = manifest.mediaType === 'NOVEL'
  // The index uses IDs and positions to request previews and downloads from
  // Inkrail. Keep the full URLs in the cached metadata and normal API response.
  const compact = compactIndex && !isBridgeSource(source)
  // The saved index reads its metadata locally and updates the directory in
  // the background. Don't force a second copy of that scrape on the way in.
  if (novel && preferLibrary) {
    const saved = await prisma.novel.findUnique({
      where: { sourceSite_sourceNovelId: { sourceSite: source, sourceNovelId: id } },
      select: { slug: true, mediaType: true, libraryEntries: { select: { id: true }, take: 1 } }
    })
    if (saved?.mediaType === 'NOVEL' && saved.libraryEntries.length) return { linkedSlug: saved.slug }
  }
  const [metadata, chapters, local] = await Promise.all([
    novel ? fetchSourceMetadata(source, id) : indexedManga(source, id, manifest.version),
    novel ? fetchSourceDirectory(source, id, { recent:true, version:manifest.version }).then(result => result.parsed.chapters) : [],
    prisma.novel.findUnique({
      where: { sourceSite_sourceNovelId: { sourceSite: source, sourceNovelId: id } },
      select: {
        id: true, slug: true, mediaType: true, sourceSite: true, sourceNovelId: true, titleOriginal: true, sourceLanguage: true,
        category: true, wordCountLabel: true, author: true, description: true, sourceStatus: true, tagsJson: true,
        syncSchedule: !novel, scrapeJobs: !novel && downloadJobs,
        libraryEntries: { include: { library: true } },
        chapters: novel && { select: { id: true, sourceChapterId: true, scrapeStatus: true } },
        mangaPages: !novel && { select: { id: true, sourcePageId: true, position: true, downloadStatus: true, updatedAt: true } }
      }
    })
  ])
  rememberSourceCovers(source, [metadata])
  const byChapter = new Map(local?.chapters?.map(chapter => [chapter.sourceChapterId, chapter]))
  const localPages = mangaPageStates(local?.mangaPages || [], local?.scrapeJobs || [])
  const byPage = new Map(localPages.map(page => [page.sourcePageId, page]))
  const torrent = manifest.capabilities?.includes('torrent')
  const byPosition = new Map(torrent ? localPages.map(page => [page.position, page]) : [])
  return {
    ...metadata, activity: mangaActivity(local?.scrapeJobs || []), syncSchedule: local?.syncSchedule,
    isTorrent: torrent, sourceName: manifest.name, repoBadge: manifest.repoBadge, sourceLanguage: metadata.language || manifest.sourceLanguage, contentWarning: manifest.contentWarning,
    metadataTranslation: novel && local ? await metadataStatus(local) : undefined,
    ...(metadata.deferredChapters ? { mangaChapters: withChapterDownloads(metadata.mangaChapters || [], localPages) } : {}),
    mediaType: manifest.mediaType, contentRating: manifest.contentRating,
    chapters: chapters.map(chapter => ({
      ...(compact ? {sourceChapterId:chapter.sourceChapterId, position:chapter.position, titleOriginal:chapter.titleOriginal, kind:chapter.kind} : chapter),
      local: byChapter.get(chapter.sourceChapterId) ?? null
    })),
    pages: metadata.pages.map(page => ({
      ...(compact ? {sourcePageId:page.sourcePageId, position:page.position} : page),
      local: byPage.get(page.sourcePageId) ?? byPosition.get(page.position) ?? null
    })),
    localNovel: local && (!novel || local.libraryEntries.length || local.chapters?.length) ? { id: local.id, slug: local.slug, libraries: local.libraryEntries.map(entry => entry.library) } : null
  }
}
// Compatibility helpers for stored jobs and imports; all website logic is external.
export const fetchHentaiNexusMetadata = (id: string) => fetchSourceMetadata('hentainexus', id)
export const fetchNhentaiMetadata = (id: string) => fetchSourceMetadata('nhentai', id)
export const fetchHitomiMetadata = (id: string, options: { forceRefresh?: boolean; revalidate?: boolean } = {}) => fetchSourceMetadata('hitomi', id, options)
