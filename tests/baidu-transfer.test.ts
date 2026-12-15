import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { baiduLinks } from '../server/services/baidu-client'

const code = readFileSync(new URL('../public/baidu-transfer.js', import.meta.url), 'utf8')
const urls = ['https://nd4.baidupcs.com/file?t=1', 'https://nd7.baidupcs.com/file?t=2']

type Open = (opts: { urls: string[], start?: number, bytes: number, size?: number, lanes?: number, nativeImage?: boolean, signal?: AbortSignal, onBytes?: (n: number) => void }) => ReadableStream<Uint8Array>
function adapter(fetch: (href: string, options: RequestInit) => Promise<Response>): Open {
  return runInNewContext(code + '\nInkrailBaidu.open', {
    fetch, URL, ReadableStream, AbortController, setTimeout, clearTimeout, DOMException, Uint8Array
  })
}

it('keeps provider-signed HTTPS destinations and never forwards login data', () => {
  expect(baiduLinks([
    'bad', 'file:///bad', 'https://nd4.baidupcs.com.bad.invalid/a',
    'https://evil@nd4.baidupcs.com/file', 'https://nd4.baidupcs.com:8443/file',
    'https://nd4.baidupcs.com/file?BduSs=do-not-return', 'https://nd7.baidupcs.com/?%73token=x',
    'http://nd4.baidupcs.com/file?t=1', ...urls
  ])).toEqual(urls)
  expect(() => baiduLinks(['https://example.com/file'])).toThrow()
})

it('covers one exact range once, reorders concurrent pieces and limits in-flight reads', async () => {
  const start = 329, bytes = 18 * 1024 * 1024 + 63
  const ranges: number[][] = []
  let active = 0, max = 0, progress = 0
  const open = adapter(async (href, opts) => {
    expect(href).toBe(urls[0])
    expect(opts).toMatchObject({ credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store', redirect:'error' })
    const range = new Headers(opts.headers).get('range')!
    const [a, b] = range.slice(6).split('-').map(Number) as [number, number]
    ranges.push([a, b])
    max = Math.max(max, ++active)
    await new Promise(resolve => setTimeout(resolve, a === start ? 12 : 1))
    active--
    return new Response(Buffer.alloc(b-a+1, a % 227), {
      status:206, headers:{ 'content-range': 'bytes '+a+'-'+b+'/'+(start+bytes), etag:'file-a' }
    })
  })
  const data = new Uint8Array(await new Response(open({ urls, start, bytes, size:start+bytes, onBytes:n => { progress += n } })).arrayBuffer())
  expect(data.length).toBe(bytes)
  expect(progress).toBe(bytes)
  expect(max).toBe(8)
  let next = start
  for (const [a,b] of ranges as [number, number][]) {
    expect(a).toBe(next)
    expect(data[a-start]).toBe(a%227)
    expect(data[b-start]).toBe(a%227)
    next = b+1
  }
  expect(next).toBe(bytes+start)
})

it('continues on a second edge from the first missing byte after a short read', async () => {
  const requests: string[] = []
  let progress = 0
  const open = adapter(async (href, opts) => {
    requests.push(new URL(href).hostname + ' ' + new Headers(opts.headers).get('range'))
    return new Response(requests.length === 1 ? '1234' : '5678', { status:206 })
  })
  const result = await new Response(open({ urls, bytes:8, onBytes:n => {progress+=n} })).text()
  expect(result).toBe('12345678')
  expect(progress).toBe(8)
  expect(requests).toEqual(['nd4.baidupcs.com bytes=0-7', 'nd7.baidupcs.com bytes=4-7'])
})

it('uses a native alternate only for small complete images missing their first byte', async () => {
  let attempts = 0
  const open = adapter(async href => {
    attempts++
    if (href === urls[0]) throw new TypeError('Network error')
    return new Response('full', { status: 206 })
  })
  const options = { urls, bytes: 4, size: 4, nativeImage: true }
  for (let i = 0; i < 2; i++) {
    await expect(new Response(open(options)).text()).rejects.toMatchObject({ name: 'BaiduImageFallback' })
  }
  // The next thumbnail does not wait for the already-stalled server.
  expect(attempts).toBe(1)
  expect(await new Response(open({ ...options, start: 7, size: 24 })).text()).toBe('full')
  expect(await new Response(open({ ...options, nativeImage: false })).text()).toBe('full')
})

it('preserves partial bytes and provider errors in native image mode', async () => {
  const options = { urls, bytes: 4, size: 4, nativeImage: true }
  const attempts: string[] = []
  const partial = adapter(async (href, opts) => {
    attempts.push(new Headers(opts.headers).get('range')!)
    return new Response(href === urls[0] ? 'ab' : 'cd', { status: 206 })
  })
  expect(await new Response(partial(options)).text()).toBe('abcd')
  expect(attempts).toEqual(['bytes=0-3', 'bytes=2-3'])
  const limited = adapter(async () => new Response(null, { status: 429 }))
  await expect(new Response(limited(options)).text()).rejects.toThrow('HTTP 429')
  const bad = adapter(async () => new Response('extra', { status: 206 }))
  await expect(new Response(bad(options)).text()).rejects.toThrow('too many')
})

it('rejects a misaligned range, oversized response, or file change', async () => {
  for (const headers of [new Headers({ 'content-range':'bytes 1-4/5' }), new Headers({ 'content-length': '6' })]) {
    const open = adapter(async () => new Response('data', { status:206, headers }))
    await expect(new Response(open({ urls, bytes:4 })).text()).rejects.toThrow('different file')
  }
  const extra = adapter(async () => new Response('12345', { status:206 }))
  await expect(new Response(extra({ urls, bytes:4 })).text()).rejects.toThrow('too many')
  let tag = 0
  const changed = adapter(async () => new Response(Buffer.alloc(2*1024*1024), {status:206,headers:{etag:'file'+tag++}}))
  await expect(new Response(changed({ urls, bytes:4*1024*1024 })).text()).rejects.toThrow('different file')
})

it('stops cleanly and respects provider rate limits', async () => {
  let requests = 0
  const open = adapter(async () => { requests++; return new Response('', { status:429 }) })
  await expect(new Response(open({ urls, bytes:4 })).text()).rejects.toThrow('HTTP 429')
  expect(requests).toBe(1)
  const ac = new AbortController()
  const stalled = adapter(async (_href, opts) => new Promise((_resolve, reject) => {
    opts.signal!.addEventListener('abort', () => reject(new Error('cancelled')))
    ac.abort()
  }))
  await expect(new Response(stalled({ urls, bytes:4, signal:ac.signal })).text()).rejects.toThrow()
})

it('keeps a free lane busy behind a slow first range without unbounded read-ahead', async () => {
  let release!: () => void
  const first = new Promise<void>(resolve => { release = resolve })
  let third!: () => void
  const refilled = new Promise<void>(resolve => { third = resolve })
  let requests = 0
  const open = adapter(async () => {
    const id = ++requests
    if (id === 1) await first
    if (id === 3) third()
    return new Response(Buffer.alloc(2 * 1024 * 1024, id), { status:206 })
  })
  const reader = open({ urls, bytes:12 * 1024 * 1024, lanes:2 }).getReader()
  await refilled
  await new Promise(resolve => setTimeout(resolve, 5))
  expect(requests).toBe(3)
  release()
  for (let n = 1; n <= 6; n++) expect((await reader.read()).value?.[0]).toBe(n)
  expect((await reader.read()).done).toBe(true)
})

it('aborts slow siblings immediately on a later 429 and frees queued requests on cancel', async () => {
  let started = 0, cancelled = 0
  const open = adapter(async (_href, opts) => {
    if (++started === 2) return new Response(null, { status:429 })
    return new Promise<Response>((_resolve, reject) => {
      opts.signal!.addEventListener('abort', () => { cancelled++; reject(new Error('stopped')) })
    })
  })
  await expect(new Response(open({ urls, bytes:24 * 1024 * 1024 })).blob()).rejects.toThrow('HTTP 429')
  expect(started).toBe(8)
  expect(cancelled).toBe(7)
  const busy = open({ urls, bytes:16 * 1024 * 1024 }).getReader()
  const queued = open({ urls, bytes:3 }).getReader()
  const read = queued.read()
  await queued.cancel()
  expect((await read).done).toBe(true)
  expect(started).toBe(16)
  await busy.cancel()
  expect(cancelled).toBe(15)
})
