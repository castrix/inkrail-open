type Cover = { url: string, referer?: string }
type Entry = Cover & { expiresAt: number }

const globalCovers = globalThis as unknown as { inkrailSourceCoverCache?: Map<string, Entry> }
const covers = globalCovers.inkrailSourceCoverCache ||= new Map<string, Entry>()
const key = (source: string, id: string) => `${source}\u0000${id}`

function webUrl(value: unknown) {
  if (typeof value !== 'string') return undefined
  try {
    const parsed = new URL(value)
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : undefined
  } catch { return undefined }
}

export function rememberSourceCovers(source: string, results: unknown) {
  if (!Array.isArray(results)) return
  for (const result of results) {
    if (!result || typeof result !== 'object') continue
    const item = result as Record<string, unknown>
    const id = typeof item.sourceNovelId === 'string' ? item.sourceNovelId : undefined
    const url = webUrl(item.coverUrl)
    if (!id || !url) continue
    covers.delete(key(source, id))
    covers.set(key(source, id), { url, referer: webUrl(item.sourceUrl), expiresAt: Date.now() + 30 * 60_000 })
  }
  while (covers.size > 2_000) covers.delete(covers.keys().next().value!)
}

export function sourceCover(source: string, id: string): Cover | undefined {
  const cacheKey = key(source, id)
  const entry = covers.get(cacheKey)
  if (!entry) return undefined
  if (entry.expiresAt <= Date.now()) { covers.delete(cacheKey); return undefined }
  return { url: entry.url, referer: entry.referer }
}
