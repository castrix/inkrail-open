import { createError } from 'h3'
import { extensionReference, isBridgeSource } from '../../shared/utils/tachiyomi'
import type { MangaPageReference } from '../../shared/scraper/types'
import { invokeSource } from './extensions'
import { parseSourcePages } from './manga-pages'
import { recentRequests } from './recent-requests'
import { nativePage } from './manga-job-scope'
import { sourceRevision } from './source-revisions'

const recentPages = recentRequests<MangaPageReference[]>(96, 60_000)

export function parseChapterPages(chapter: string, raw: unknown) {
  const pages = parseSourcePages(raw).sort((a, b) => a.position - b.position)
  if (!pages.length) throw createError({ statusCode: 404, statusMessage: 'No chapter pages available' })
  let previous = 0
  for (const [i, page] of pages.entries()) {
    const match = nativePage.exec(page.sourcePageId)
    // Positions are contiguous. IDs may have holes when a publisher omits a broken page.
    if (!match || match[1] !== chapter || page.position !== i + 1 || Number(match[2]) <= previous) {
      throw new Error('Invalid chapter page reference')
    }
    previous = Number(match[2])
  }
  return pages
}

// Share a validated list between the reader manifest and its image requests.
// The runtime only dispatches this method for a declared, signed capability.
export function nativeChapterPages(source: string, id: string, chapter: string, refresh = false) {
  if (isBridgeSource(source) || !extensionReference.test(chapter)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid native chapter' })
  }
  const key = JSON.stringify([source, sourceRevision(source), id, chapter])
  return recentPages(key, async () => parseChapterPages(chapter,
    await invokeSource(source, 'chapterPages', { id, chapter, ...(refresh ? { forceRefresh: true } : {}) })), refresh)
}
