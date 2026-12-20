import { describe, expect, it, vi } from 'vitest'
import { createR2UsageCache, scanBucketUsage } from '../server/services/r2-usage'

const xml = (sizes: Array<number | string>, next = '') =>
  '<ListBucketResult><IsTruncated>' + !!next + '</IsTruncated><KeyCount>' + sizes.length +
  '</KeyCount>' + sizes.map(size => '<Contents><Size>' + size + '</Size></Contents>').join('') +
  (next ? '<NextContinuationToken>' + next + '</NextContinuationToken>' : '') + '</ListBucketResult>'
const client = (list = vi.fn(async (..._args: unknown[]) => xml([20]))) => ({ identity: 'test1', bucket: 'owner-bucket', list })
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve() }

describe('actual R2 bucket usage', () => {
  it('sums the whole bucket, paginates with escaped opaque tokens, includes zero-byte objects', async () => {
    const c = client(vi.fn(async (_prefix, token) => token ? xml([14]) : xml([700, 0], 'a&amp;b')))
    expect(await scanBucketUsage(c, () => 3)).toEqual({ objects: 3, bytes: 714, checkedAt: 3 })
    expect(c.list.mock.calls).toEqual([['', undefined], ['', 'a&b']])
  })
  it('reports a successful empty result as zero, not unknown', async () => {
    expect(await scanBucketUsage(client(vi.fn(async () => xml([]))), () => 4)).toEqual({ objects: 0, bytes: 0, checkedAt: 4 })
  })
  it('fails a partial scan on malformed size or an invalid continuation', async () => {
    await expect(scanBucketUsage(client(vi.fn(async () => xml(['bad']))))).rejects.toThrow('Invalid R2 size')
    await expect(scanBucketUsage(client(vi.fn(async () => xml([1], 'loop'))))).rejects.toThrow('Invalid R2 continuation token')
    await expect(scanBucketUsage(client(vi.fn(async () => '<Error/>')))).rejects.toThrow('Invalid R2 listing')
  })
  it('returns immediately, shares in-flight work and retains stale usage on error with cooldown', async () => {
    let t = 1
    const c = client()
    const read = createR2UsageCache(() => t)
    expect(read(c)).toMatchObject({ usage: null, checking: true })
    expect(read(c)).toMatchObject({ usage: null, checking: true })
    expect(c.list).toHaveBeenCalledTimes(1)
    await flush()
    expect(read(c)).toMatchObject({ usage: { bytes: 20, checkedAt: 1 }, checking: false, stale: false })
    t += 600_000
    c.list.mockRejectedValueOnce(Error('unreachable'))
    expect(read(c)).toMatchObject({ usage: { bytes: 20 }, checking: true, stale: true })
    await flush()
    expect(read(c)).toMatchObject({ usage: { bytes: 20 }, checking: false, stale: true, unavailable: true })
    expect(c.list).toHaveBeenCalledTimes(2)
    t += 120_001
    expect(read(c)).toMatchObject({ checking: true })
    await flush()
    expect(read(c)).toMatchObject({ usage: { checkedAt: t }, checking: false, stale: false, unavailable: false })
  })
  it('never exposes the previous bucket snapshot when the account changes', async () => {
    const read = createR2UsageCache()
    read(client())
    await flush()
    expect(read({ ...client(), identity: 'new' }).usage).toBeNull()
  })
})
