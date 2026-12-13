/** Coalesce work for the same title and reuse successful values briefly.
 * This is for interactive reads. Writes, sync and repair still fetch fresh data. */
export function recentRequests<T>(limit: number, lifetimeMs: number) {
  const records = new Map<string, { expires: number, result: Promise<T> }>()
  function store(key: string, entry: { expires: number, result: Promise<T> }) {
    records.delete(key)
    records.set(key, entry)
    while (records.size > limit) records.delete(records.keys().next().value!)
  }
  function request(key: string, load: () => Promise<T>, refresh = false): Promise<T> {
    const existing = records.get(key)
    if (existing && (existing.expires === Infinity || !refresh && existing.expires > Date.now())) return existing.result
    const entry = { expires: Infinity, result: Promise.resolve().then(load) }
    store(key, entry)
    entry.result.then(() => { entry.expires = Date.now() + lifetimeMs }, () => {
      if (records.get(key) === entry) records.delete(key)
    })
    return entry.result
  }
  request.prime = (key: string, value: T) => {
    store(key, { expires: Date.now() + lifetimeMs, result: Promise.resolve(value) })
  }
  return request
}
