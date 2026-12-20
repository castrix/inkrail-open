type BrowseQuery = Record<string, string | number>
type CatalogPage = { results: any[], hasNext: boolean }
type PreparedPage = { expires: number; response: Promise<CatalogPage> }
const prepared = new Map<string, PreparedPage>()

export function useInvalidateCatalogs() {
  const retained = useState('source-browse-retained-v4', () => ({}))
  return () => {
    prepared.clear()
    retained.value = {}
  }
}

function requestKey(source: string, version: string, query: BrowseQuery) {
  return JSON.stringify([source, version, Object.entries(query).sort(([a], [b]) => a.localeCompare(b))])
}

export type CatalogField = {
  key: string; label: string; type: string; options?: string[]; default?: string; browseOnly?: boolean
}

// Warm the same request the results page will use. Never send stale fields
// left over from an older source version or a previous search mode.
export function catalogFilters(fields: CatalogField[], values: Record<string, unknown> | null, query = '') {
  const params: Record<string, string> = {}
  for (const field of fields) {
    if (query.trim() && field.browseOnly) continue
    const value = values?.[field.key]
    params[field.key] = typeof value === 'string' && (field.type !== 'select' || field.options?.includes(value))
      ? value : field.default ?? field.options?.[0] ?? ''
  }
  return params
}

export function prepareCatalog(source: any) {
  if (source.builtIn || source.mediaType === 'FORUM' || source.mediaType === 'REELS' || (navigator as Navigator & { connection?: { saveData: boolean } }).connection?.saveData) return
  let saved
  try { saved = JSON.parse(localStorage.getItem('inkrail:search:source:' + source.id) || 'null') } catch { /* Storage is optional. */ }
  const term = typeof saved?.query === 'string' ? saved.query.trim() : ''
  if (!term && (source.capabilities?.includes('browser') || (source.capabilities && !source.capabilities.includes('browse')))) return
  // A retained session already has intermediate pages. A new session always
  // starts at page one so switching between infinite and paged never leaves gaps.
  const query: BrowseQuery = { ...catalogFilters(source.filters || [], saved?.filters, term), query: term, page: 1 }
  const key = requestKey(source.id, source.version, query)
  const prior = prepared.get(key)
  if (prior && prior.expires > Date.now()) return prior.response
  for (const [id, item] of prepared) if (item.expires <= Date.now()) prepared.delete(id)
  const response: Promise<CatalogPage> = $fetch(`/api/sources/${source.id}/browse`, { query, retry: 0 })
  prepared.set(key, { response, expires: Date.now() + 30_000 })
  response.catch(() => { if (prepared.get(key)?.response === response) prepared.delete(key) })
  return response
}

export function loadCatalog(source: string, version: string, query: BrowseQuery, signal: AbortSignal): Promise<CatalogPage> {
  const key = requestKey(source, version, query)
  const ready = prepared.get(key)
  prepared.delete(key)
  if (ready && ready.expires > Date.now()) return ready.response
  return $fetch(`/api/sources/${source}/browse`, { query, signal })
}
