type UsageClient = { identity: string; bucket: string; list(prefix: string, token?: string): Promise<string> }
type Snapshot = { objects: number; bytes: number; checkedAt: number }
const FRESH_MS = 10 * 60_000
const RETRY_MS = 2 * 60_000
const SCAN_MS = 4 * 60_000
const decodeXml = (input: string) => input.replace(/&(amp|lt|gt|quot|apos);/g,
  (_, entity: 'amp' | 'lt' | 'gt' | 'quot' | 'apos') => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[entity])

export async function scanBucketUsage(client: UsageClient, now = Date.now): Promise<Snapshot> {
  const deadline = now() + SCAN_MS
  const tokens = new Set<string>()
  let objects = 0, bytes = 0, token: string | undefined
  do {
    if (now() >= deadline || tokens.size >= 10_000) throw Error('R2 usage scan exceeded its limit')
    const xml = await client.list('', token)
    const state = xml.match(/<IsTruncated>\s*(true|false)\s*<\/IsTruncated>/)?.[1]
    if (!xml.includes('<ListBucketResult') || !state) throw Error('Invalid R2 listing response')
    const entries = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)]
    const keyCount = xml.match(/<KeyCount>\s*(\d+)\s*<\/KeyCount>/)?.[1]
    if (keyCount !== undefined && Number(keyCount) !== entries.length) throw Error('Incomplete R2 listing response')
    for (const [, entry] of entries) {
      const size = Number(entry?.match(/<Size>\s*(\d+)\s*<\/Size>/)?.[1] ?? NaN)
      if (!Number.isSafeInteger(size) || !Number.isSafeInteger(bytes + size)) throw Error('Invalid R2 size')
      bytes += size
      objects++
    }
    if (state === 'false') return { objects, bytes, checkedAt: now() }
    token = decodeXml(xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1] || '')
    if (!token || tokens.has(token)) throw Error('Invalid R2 continuation token')
    tokens.add(token)
  } while (true)
}

// One scan per process at a time. Never return a partially summed bucket or
// reuse a snapshot from a different bucket/account.
export function createR2UsageCache(now = Date.now, scan = scanBucketUsage) {
  let origin = '', value: Snapshot | null = null, running = false, retryAt = 0, failed = false, generation = 0
  return (client: UsageClient) => {
    if (origin !== client.identity) {
      origin = client.identity; generation++
      value = null
      retryAt = 0
      failed = false
    }
    const at = now()
    const stale = !!value && at - value.checkedAt >= FRESH_MS
    if (!running && (!value || stale) && at >= retryAt) {
      running = true
      const requestGeneration = generation
      void scan(client, now).then(result => {
        if (requestGeneration !== generation) return
        value = result
        failed = false
        retryAt = 0
      }, () => {
        if (requestGeneration !== generation) return
        failed = true
        retryAt = now() + RETRY_MS
      }).finally(() => { running = false })
    }
    return { bucket: client.bucket, usage: value, checking: running, stale, unavailable: failed }
  }
}

export const r2Usage = createR2UsageCache()
