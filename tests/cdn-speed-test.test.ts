import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cdnSpeedTestFile } from '../server/services/cdn-speed-test'
import { createR2Client } from '../server/services/r2-client'
import { downloadEstimate } from '../shared/utils/download-estimate'
import { measureRead } from '../shared/utils/read-speed-test'

const stub = vi.hoisted(() => ({
  provider: 'r2', enabled: true, baidu: vi.fn(), r2: vi.fn()
}))
vi.mock('../server/services/baidu-sync', () => ({ baiduSettings: async () => ({ provider: stub.provider, cdn: false }) }))
vi.mock('../server/services/baidu-cdn', () => ({ baiduSpeedTestFile: stub.baidu }))
vi.mock('../server/services/r2-client', async importOriginal => ({
  ...await importOriginal<typeof import('../server/services/r2-client')>(), r2Client: stub.r2
}))
vi.mock('../server/services/r2-state', () => ({ r2Status: async () => ({ enabled: stub.enabled }) }))

const MiB = 1024 ** 2
const bytes = 16 * MiB
const sample = { provider: 'r2' as const, urls: ['https://test.invalid/read'], bytes }
const client = createR2Client({
  bucket: 'test', key: 'sample', secret: 'test-value', endpoint: 'https://' + '0'.repeat(32) + '.r2.cloudflarestorage.com'
})
const head = () => new Response(null, { headers: { 'Content-Length': String(bytes) } })
beforeEach(() => {
  stub.provider = 'r2'
  stub.enabled = true
  stub.r2.mockResolvedValue(client)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('uses the current delivery selection for each run even with the CDN switch off', async () => {
  const request = vi.fn(async () => head())
  vi.stubGlobal('fetch', request)
  stub.enabled = false
  const file = await cdnSpeedTestFile()
  expect(file).toMatchObject({ ready: true, provider: 'r2', bytes })
  const signed = new URL(file.urls[0]!)
  expect(signed.pathname).toBe('/test/inkrail/checks/read-16MiB-v1.bin')
  expect(signed.searchParams.get('X-Amz-Expires')).toBe('120')
  expect(request).toHaveBeenCalledTimes(1)
  expect(stub.baidu).not.toHaveBeenCalled()
  stub.provider = 'baidu'
  stub.baidu.mockResolvedValueOnce({ ready: true, bytes, urls: ['https://example.invalid/baidu'] })
  expect(await cdnSpeedTestFile()).toEqual({ ready: true, provider: 'baidu', bytes, urls: ['https://example.invalid/baidu'] })
  expect(stub.r2).toHaveBeenCalledTimes(1)
})

it('creates one anonymous sample only on a confirmed missing object and coalesces preparations', async () => {
  const calls: string[] = []
  let ifMissing: string | null = null, length = 0
  vi.stubGlobal('fetch', async (request: Request) => {
    calls.push(request.method)
    if (request.method === 'HEAD') return new Response(null, { status: 404 })
    ifMissing = request.headers.get('if-none-match')
    const data = await request.arrayBuffer()
    length = data.byteLength
    const etag = createHash('md5').update(new Uint8Array(data)).digest('hex')
    return new Response(null, { headers: { etag } })
  })
  const files = await Promise.all([cdnSpeedTestFile(), cdnSpeedTestFile()])
  expect(files.every(f => f.ready && f.bytes === bytes)).toBe(true)
  expect(calls).toEqual(['HEAD', 'PUT'])
  expect(ifMissing).toBe('*')
  expect(length).toBe(bytes)
})

it.each([403, 404, 500, 200])('never overwrites or changes providers on failed or invalid lookup %s', async status => {
  stub.enabled = status !== 404
  const calls: string[] = []
  vi.stubGlobal('fetch', async (request: Request) => {
    calls.push(request.method)
    return new Response(null, { status })
  })
  await expect(cdnSpeedTestFile()).rejects.toMatchObject({ statusCode: status === 404 ? 409 : 503, data: { provider: 'r2' } })
  expect(calls).toEqual(['HEAD'])
  expect(stub.baidu).not.toHaveBeenCalled()
})

it('excludes warmup and waits for sustained throughput', () => {
  const samples = Array.from({ length: 27 }, (_, i) => ({ ms: 250 * i, bytes: 250000 * Math.max(0, i - 6) }))
  expect(downloadEstimate(samples.slice(0, -1)).stable).toBe(false)
  expect(downloadEstimate(samples)).toEqual({ live: 8, sustained: 8, stable: true })
  expect(downloadEstimate(samples.map(r => ({ ...r, bytes: Math.min(r.bytes, 3000000) }))).stable).toBe(false)
  expect(downloadEstimate([{ ms: 0, bytes: 0 }, { ms: 400, bytes: 1000000 }]).sustained).toBe(20)
})

it('never reuses the browser cache and caps data even if transfers finish almost instantly', async () => {
  const body = new Uint8Array(4 * MiB)
  let calls = 0
  vi.stubGlobal('fetch', async (url: string, opts: RequestInit) => {
    expect(url).toBe(sample.urls[0])
    expect(opts).toMatchObject({ cache: 'no-store', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' })
    const range = new Headers(opts.headers).get('range')!
    calls++
    return new Response(new ReadableStream({ start(c) { c.enqueue(body); c.close() } }), {
      status: 206, headers: { 'Content-Range': range.replace('=', ' ') + '/' + bytes }
    })
  })
  const result = await measureRead(sample, new AbortController().signal, vi.fn())
  expect(result).toMatchObject({ phase: 'limit', bytes: 128 * MiB })
  expect(calls).toBe(32)
})

it('rejects truncated or non-range reads and never falls back to a host URL', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(new Response('text'))
    .mockResolvedValueOnce(new Response('short', { status: 206, headers: { 'Content-Range': 'bytes 0-4194303/' + bytes } }))
  vi.stubGlobal('fetch', request)
  await expect(measureRead(sample, new AbortController().signal, vi.fn())).rejects.toThrow('range')
  await expect(measureRead(sample, new AbortController().signal, vi.fn())).rejects.toThrow('Incomplete')
  expect(request.mock.calls.map(c => c[0])).toEqual([...sample.urls, ...sample.urls])
})

it('cancels pending reads on stop and rejects a stalled connection', async () => {
  vi.useFakeTimers()
  const aborted = vi.fn()
  vi.stubGlobal('fetch', (_url: string, opts: RequestInit) => new Promise((_resolve, reject) => {
    opts.signal!.addEventListener('abort', () => { aborted(); reject(opts.signal!.reason) })
  }))
  const stop = new AbortController()
  const task = measureRead(sample, stop.signal, vi.fn())
  stop.abort()
  await expect(task).rejects.toMatchObject({ name: 'AbortError' })
  const stalled = expect(measureRead(sample, new AbortController().signal, vi.fn())).rejects.toThrow('stopped sending')
  await vi.advanceTimersByTimeAsync(7500)
  await stalled
  expect(aborted).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})
