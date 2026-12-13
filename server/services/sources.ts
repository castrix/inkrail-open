import { sourceRevision } from './source-revisions'
import { mangaActivity, downloadJobs } from './manga-downloads'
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
const pageSchema = z.object({ sourcePageId: ref, sourceUrl: url, thumbnailUrl: url, position: z.number().int().positive() })
const metadataSchema = z.object({ sourceNovelId: ref, sourceUrl: url, indexUrl: url, titleOriginal: z.string().min(1), author: nullable, category: nullable, wordCountLabel: nullable, sourceStatus: nullable, description: nullable, coverUrl: url.nullable().default(null), sourceUpdatedAt: z.coerce.date().nullable().default(null) })
export function parseSourcePages(input: unknown) {
  const pages = z.array(pageSchema).parse(input)
  if (new Set(pages.map(p => p.sourcePageId)).size !== pages.length || new Set(pages.map(p => p.position)).size !== pages.length) throw new Error('Duplicate manga pages')
  return pages
}

export async function fetchSourceMetadata(source: string, id: string, options: { forceRefresh?: boolean; revalidate?: boolean } = {}): Promise<MangaMetadata> {
  const manifest = await sourceManifest(source)
  const revision = sourceRevision(source)
  const metadataKey = `metadata:${source}:${revision}:${id}`
  const forceRefresh = options.forceRefresh === true
  const load = () => invokeSource(source, 'metadata', { id, ...options })
  const raw = forceRefresh || isBridgeSource(source) ? await load() : await cachedSourceSearch(metadataKey, load, options.revalidate)
  const metadata = metadataSchema.parse(raw)
  if (metadata.sourceNovelId !== id) throw new Error('Source returned a different item ID')
  const pages = manifest.mediaType === 'MANGA' ? parseSourcePages(raw.pages || await invokeSource(source, 'pages', { id })) : []
  const deferredChapters = isBridgeSource(source) && raw.deferredChapters === true
  const result: MangaMetadata = { ...metadata, sourceSite: source, pages, ...(deferredChapters ? { deferredChapters } : {}), mangaChapters: deferredChapters ? parseDeferredChapters(raw.mangaChapters) : manifest.mediaType === 'MANGA' ? parseMangaChapters(raw.mangaChapters, pages) : undefined, tags: z.array(z.string()).parse(raw.tags || []), language: raw.language || manifest.sourceLanguage, publisher: raw.publisher || null, favoriteCount: raw.favoriteCount || null }
  if (forceRefresh && result.mangaChapters?.length && revision === sourceRevision(source)) {
    // Publish a validated directory to both caches. The page refresh can
    // read the new chapters without issuing a second source request.
    recentManga.prime(mangaKey(source, id, manifest.version), result)
    if (!isBridgeSource(source)) rememberSourceSearch(metadataKey, raw)
  }
  return result
}
export async function fetchSourceDirectory(source: string, id: string): Promise<{ parsed: ParsedIndex, transport: string }> {
  const parsed = z.object({ chapters: z.array(z.object({ sourceChapterId: ref, sourceUrl: url, position: z.number().int().positive(), titleOriginal: z.string(), kind: z.enum(['MAIN','EXTRA','ANNOUNCEMENT','UNKNOWN']) })), complete: z.boolean(), expectedCount: z.number().nullable() }).parse(await invokeSource(source, 'chapters', { id }))
  if (!parsed.complete) throw new Error('Source returned an incomplete chapter directory')
  if (new Set(parsed.chapters.map(c => c.sourceChapterId)).size !== parsed.chapters.length) throw new Error('Duplicate chapter IDs')
  return { parsed, transport: 'extension' }
}
// Only the source directory is cached. Read the library and download state on every visit.
const recentChapters = recentRequests<ParsedIndex['chapters']>(32, 60_000)
const recentManga = recentRequests<MangaMetadata>(100, 60_000)
const mangaKey = (source: string, id: string, version: string) => JSON.stringify([source, sourceRevision(source), version, id])
export function indexedManga(source: string, id: string, version: string) {
  return recentManga(mangaKey(source, id, version), () => fetchSourceMetadata(source, id))
}

export async function sourceDetails(source: string, id: string, preferLibrary = false) {
  const manifest = await sourceManifest(source)
  const novel = manifest.mediaType === 'NOVEL'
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
    novel ? recentChapters(JSON.stringify([source, sourceRevision(source), manifest.version, id]), async () => (await fetchSourceDirectory(source, id)).parsed.chapters) : [],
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
  const byPage = new Map(local?.mangaPages?.map(page => [page.sourcePageId, page]))
  const torrent = manifest.capabilities?.includes('torrent')
  const byPosition = new Map(torrent ? local?.mangaPages?.map(page => [page.position, page]) : [])
  return {
    ...metadata, activity: mangaActivity(local?.scrapeJobs || []), syncSchedule: local?.syncSchedule,
    isTorrent: torrent, sourceName: manifest.name, repoBadge: manifest.repoBadge, sourceLanguage: metadata.language || manifest.sourceLanguage, contentWarning: manifest.contentWarning,
    metadataTranslation: novel && local ? await metadataStatus(local) : undefined,
    ...(metadata.deferredChapters ? { mangaChapters: withChapterDownloads(metadata.mangaChapters || [], local?.mangaPages || []) } : {}),
    mediaType: manifest.mediaType, contentRating: manifest.contentRating,
    chapters: chapters.map(chapter => ({ ...chapter, local: byChapter.get(chapter.sourceChapterId) ?? null })),
    pages: metadata.pages.map(page => ({ ...page, local: byPage.get(page.sourcePageId) ?? byPosition.get(page.position) ?? null })),
    localNovel: local && (!novel || local.libraryEntries.length || local.chapters?.length) ? { id: local.id, slug: local.slug, libraries: local.libraryEntries.map(entry => entry.library) } : null
  }
}
// Compatibility helpers for stored jobs and imports; all website logic is external.
export const fetchHentaiNexusMetadata = (id: string) => fetchSourceMetadata('hentainexus', id)
export const fetchNhentaiMetadata = (id: string) => fetchSourceMetadata('nhentai', id)
export const fetchHitomiMetadata = (id: string, options: { forceRefresh?: boolean; revalidate?: boolean } = {}) => fetchSourceMetadata('hitomi', id, options)
