import { sourceRevision } from './source-revisions'
import { invokeSource } from './extensions'
import { cachedSourceSearch, freshSourceSearch } from './search-cache'

const summaryKey = (source: string, id: string) => `summary-v2:${source}:${sourceRevision(source)}:${id}`

export function cachedSummary(source: string, id: string) {
  return freshSourceSearch(summaryKey(source, id))
}

export function sourceSummary(source: string, id: string) {
  return cachedSourceSearch(summaryKey(source, id), async () => {
    const key = `metadata:${source}:${sourceRevision(source)}:${id}`
    // Keep card responses out of the full metadata cache.
    const metadata = source === 'hitomi'
      ? freshSourceSearch(key) || await invokeSource(source, 'metadata', { id, summaryOnly:true })
      : await cachedSourceSearch(key, () => invokeSource(source, 'metadata', { id }))
    return {
      sourceNovelId: metadata.sourceNovelId,
      sourceUrl: metadata.sourceUrl || null,
      titleOriginal: metadata.titleOriginal,
      author: metadata.author || null,
      publisher: metadata.publisher || null,
      coverUrl: metadata.coverUrl || null,
      category: metadata.category || null,
      language: metadata.language || null,
      sourceStatus: metadata.sourceStatus || null,
      tags: Array.isArray(metadata.tags) ? metadata.tags.slice(0, 8) : [],
      deferred: false
    }
  })
}
