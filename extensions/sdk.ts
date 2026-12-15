import type { ForumRequest, ForumResponse } from '../shared/utils/forum'
/** Inkrail protocol v1. Package source code is compiled to a single ESM entry before publishing. */
export interface SourceContext { config: Record<string, string>; signal: AbortSignal; dataDir: string }
export interface SourceItem { sourceNovelId: string; sourceUrl: string; indexUrl: string; titleOriginal: string; author?: string | null; description?: string | null; coverUrl?: string | null; sourceUpdatedAt?: string | null }
export interface Page { sourcePageId: string; position: number; sourceUrl: string; thumbnailUrl: string }
export interface MangaChapter { sourceChapterId: string; position: number; titleOriginal: string; sourcePageIds: string[] }
export interface Chapter { sourceChapterId: string; sourceUrl: string; position: number; titleOriginal: string; kind: 'MAIN' | 'EXTRA' | 'ANNOUNCEMENT' | 'UNKNOWN' }
export type TorrentFallbackReason = 'no-torrent-worker' | 'torrent-client-unavailable' | 'torrent-stalled' | 'zero-seeds' | 'no-torrent'
export type TorrentSelection = { base64: string; name: string; seeds: number; sourceUrl: string }
  | { fallback: 'pages'; reason: 'zero-seeds' | 'no-torrent' }
export interface Source {
  metadata(params: { id: string; forceRefresh?: boolean }, context: SourceContext): Promise<SourceItem & { pages?: Page[]; mangaChapters?: MangaChapter[]; deferredChapters?: boolean; tags?: string[]; language?: string }>;
  search?(params: { query: string; page: number; [filter: string]: unknown }, context: SourceContext): Promise<{ results: SourceItem[]; hasNext: boolean }>;
  browse?: Source['search'];
  /** Owner-only forum lists, read-only pages and opaque media handles. Credentials are used only by connect. */
  threads?(params: ForumRequest, context: SourceContext): Promise<ForumResponse>;
  chapters?(params: { id: string }, context: SourceContext): Promise<{ chapters: Chapter[]; complete: boolean; expectedCount: number | null }>;
  chapter?(params: { id: string; bookId: string; url: string }, context: SourceContext): Promise<{ titleOriginal: string; paragraphs: string[]; publishedAt: string | null }>;
  pages?(params: { id: string }, context: SourceContext): Promise<Page[]>;
  /** For deferred chapter directories. Preserve page IDs as "<chapter>:<page>" across refreshes. */
  chapterPages?(params: { id: string; chapter: string; forceRefresh?: boolean }, context: SourceContext): Promise<Page[]>;
  asset?(params: { url: string; referer?: string; purpose?: 'download' }, context: SourceContext): Promise<{ base64: string }>;
  torrent?(params: { id: string; allowImageFallback?: boolean; previousSeeds?: number }, context: SourceContext): Promise<TorrentSelection>;
  /** Opt in to handling an unavailable torrent through a complete ordered set of gallery pages. */
  torrentFallback?(params: { id: string; reason: TorrentFallbackReason; wordCountLabel: string | null }, context: SourceContext): Promise<Page[]>;
  resolve?(params: { url: string }, context: SourceContext): Promise<{ id: string }>;
  /** Only open may include an affected chapter URL. Verify the origin and allowed paths before using it. */
  browser?(params: { action: 'open' | 'status' | 'close'; verificationUrl?: string }, context: SourceContext): Promise<{
    status: 'CLOSED' | 'OPENING' | 'READY' | 'VERIFICATION_REQUIRED' | 'ERROR'; canClose?: boolean
  }>;
  health?(): Promise<void>;
}
