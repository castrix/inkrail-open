import { createHash } from 'node:crypto'
import { load } from 'cheerio'
import { createError } from 'h3'
import { R2Error, type R2Client } from './r2-client'
import { R2_PREFIX, r2ObjectKey } from './r2-key'

export type BinClient = Pick<R2Client, 'identity' | 'list' | 'head'>
type Pending = { path: string; next: string }
type Check = { revision: string; until: number; result: Promise<Set<string>> }

// The deletion queue records local removals, including files deleted before
// the first upload. Only an exact R2 object is a readable Cloud Bin entry.
export const binGroupPath = (path: string) => path.match(/^library\/[^/]+\//)?.[0] || path
const cache = new Map<string, Check>()
const cacheKey = (client: BinClient, group: string) => client.identity + ':' + group
export function forgetBinCopy(client: BinClient, path: string) {
  cache.delete(cacheKey(client, binGroupPath(path)))
}

export function noBinCopy() {
  return createError({ statusCode: 410, statusMessage: 'No R2 backup found for this selection' })
}

async function checkGroup(client: BinClient, group: string, rows: Pending[]) {
  const found = new Set<string>()
  const signal = AbortSignal.timeout(12000)
  if (rows.length === 1) {
    const path = rows[0]!.path
    try {
      await client.head(r2ObjectKey(path), signal)
      found.add(path)
    } catch (err) {
      if (!(err instanceof R2Error && err.status === 404)) throw err
    }
    return found
  }

  // One paginated listing per title instead of a HEAD request per page.
  // Never infer absence from a failed, malformed or incomplete listing.
  const wanted = new Set(rows.map(row => r2ObjectKey(row.path)))
  const prefix = R2_PREFIX + group
  const seen = new Set<string>()
  let token: string | undefined
  do {
    signal.throwIfAborted()
    const xml = await client.list(prefix, token, signal)
    const $ = load(xml, { xml: true })
    const complete = $('IsTruncated').text()
    const entries = $('Contents')
    if (!xml.trimEnd().endsWith('</ListBucketResult>') || $('ListBucketResult').length !== 1 || $('EncodingType').text() !== 'url' ||
        !/^(true|false)$/.test(complete) || $('KeyCount').text() !== String(entries.length)) {
      throw new R2Error('invalid')
    }
    for (const item of entries.toArray()) {
      const key = decodeURIComponent($(item).find('Key').text())
      if (!key.startsWith(prefix)) throw new R2Error('invalid')
      if (wanted.has(key)) found.add(key.slice(R2_PREFIX.length))
    }
    if (complete === 'false' || found.size === wanted.size) break
    token = $('NextContinuationToken').text()
    if (!token || seen.has(token)) throw new R2Error('invalid')
    seen.add(token)
  } while (token)
  return found
}

function checkedGroup(client: BinClient, group: string, rows: Pending[], fresh: boolean) {
  const key = cacheKey(client, group)
  const revision = createHash('sha256').update(JSON.stringify(rows.map(row => [row.path, row.next]))).digest('hex')
  const saved = cache.get(key)
  if (!fresh && saved?.revision === revision && saved.until > Date.now()) return saved.result
  const result = checkGroup(client, group, rows).catch(() => {
    if (cache.get(key)?.result === result) cache.delete(key)
    throw createError({ statusCode: 503, statusMessage: 'Could not check R2 backups' })
  })
  if (cache.size >= 256) cache.delete(cache.keys().next().value!)
  cache.set(key, { revision, until: Date.now() + 60_000, result })
  return result
}

export async function verifiedBinRows<T extends Pending>(client: BinClient, rows: T[], fresh = false) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const group = binGroupPath(row.path)
    const batch = groups.get(group)
    if (batch) batch.push(row)
    else groups.set(group, [row])
  }
  const available = new Set<string>()
  const remaining = groups.entries()
  await Promise.all(Array.from({ length: Math.min(groups.size, 4) }, async () => {
    for (const [group, batch] of remaining) {
      const paths = await checkedGroup(client, group, batch, fresh).catch(error => {
        groups.clear()
        throw error
      })
      for (const path of paths) available.add(path)
    }
  }))
  return rows.filter(row => available.has(row.path))
}
