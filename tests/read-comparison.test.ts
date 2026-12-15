import { afterEach, expect, it, vi } from 'vitest'
import { compareReads, readHistory, type Comparison } from '../shared/utils/read-comparison'
import { measurePing, measureRead, readLimitMiB } from '../shared/utils/read-speed-test'

const provider = 'r2' as const
const cdnFaster = { provider, cdn: 280, inkrail: 80, testedAt: 123 }
const hostFaster = { ...cdnFaster, inkrail: 320 }
const off = { provider, cdn: false }
const on = { provider, cdn: true }
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('only offers to switch when the other destination was faster', () => {
  expect(compareReads(cdnFaster, off)).toEqual({ action: 'enable', faster: 'cdn', close: false, ratio: 3.5 })
  expect(compareReads(cdnFaster, on).action).toBe('current')
  expect(compareReads(hostFaster, on)).toMatchObject({ action: 'disable', faster: 'inkrail' })
  expect(compareReads(hostFaster, off).action).toBe('current')
  expect(compareReads({ ...cdnFaster, provider: 'baidu' }, { ...off, provider: 'baidu' }).action).toBe('enable')
  expect(compareReads({ ...cdnFaster, cdn: 80 }, off).action).toBe('close')
  expect(compareReads({ ...cdnFaster, cdn: 83.9 }, off).action).toBe('close')
  expect(compareReads({ ...cdnFaster, cdn: 84 }, off).action).toBe('enable')
  expect(compareReads({ ...cdnFaster, inkrail: 282 }, on).action).toBe('close')
})

it('withholds switching for stale results, failed settings, imports and cloud-only libraries', () => {
  expect(compareReads(cdnFaster, { ...off, provider: 'baidu' }).action).toBe('changed')
  expect(compareReads(cdnFaster, null).action).toBe('unknown')
  expect(compareReads(hostFaster, { ...on, setup: { importing: true } }).action).toBe('importing')
  expect(compareReads(hostFaster, { ...on, mount: { mode: 'stream' } }).action).toBe('stream')
})

it('accepts only the last five finite, paired read results without sample links', () => {
  const valid: Comparison[] = Array.from({ length: 6 }, (_, i) => ({ ...cdnFaster, testedAt: 10 - i }))
  const rows = [null, {}, { ...off, upload: 4 }, { ...cdnFaster, inkrail: null },
    { ...cdnFaster, inkrail: 0 }, { ...cdnFaster, cdn: -3 }, { ...cdnFaster, provider: 'unknown' },
    ...valid.map(row => ({ ...row, urls: ['private'] }))]
  expect(readHistory(JSON.stringify(rows))).toEqual(valid.slice(0, 5))
  const withPing = { ...cdnFaster, cdnPing: 12, inkrailPing: 0 }
  expect(readHistory(JSON.stringify([withPing]))).toEqual([withPing])
  expect(readHistory(JSON.stringify([{ ...withPing, cdnPing: 'url', inkrailPing: -10 }]))).toEqual([cdnFaster])
  expect(readHistory('corrupt')).toEqual([])
  expect(readHistory(null)).toEqual([])
})

const host = { provider: 'inkrail' as const }
const MiB = 2 ** 20
const block = new Uint8Array(4 * MiB)
const octets = { 'content-type': 'application/octet-stream' }

it('measures only uncached same-origin Inkrail downloads within the same hard cap as the CDN', async () => {
  const offsets = new Set<number>()
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    const endpoint = new URL(url, 'http://localhost')
    expect(endpoint.origin + endpoint.pathname).toBe('http://localhost/api/speedtest/download')
    expect(endpoint.searchParams.get('bytes')).toBe(String(block.byteLength))
    offsets.add(Number(endpoint.searchParams.get('stream')))
    expect(options.method || 'GET').toBe('GET')
    expect(options).toMatchObject({ cache: 'no-store', mode: 'same-origin', redirect: 'error', credentials: 'same-origin' })
    return new Response(new ReadableStream({ start(c) { c.enqueue(block); c.close() } }), { headers: octets })
  })
  const completed = await measureRead(host, new AbortController().signal, vi.fn())
  expect(completed).toMatchObject({ phase: 'limit', bytes: readLimitMiB * MiB, streams: 4 })
  expect(completed.speed).toBeGreaterThan(0)
  expect(offsets.size).toBe(32)
})

it('never counts a login page, redirect, error, or partial host response as read speed', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(new Response('<html>'))
    .mockResolvedValueOnce(new Response(null, { status: 302 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response('wrong', { headers: { ...octets, 'content-length': '5' } }))
    .mockResolvedValueOnce(new Response('short', { headers: octets }))
  vi.stubGlobal('fetch', request)
  for (let i = 0; i < 4; i++) await expect(measureRead(host, new AbortController().signal, vi.fn())).rejects.toThrow('Invalid Inkrail')
  await expect(measureRead(host, new AbortController().signal, vi.fn())).rejects.toThrow('Incomplete')
  expect(request).toHaveBeenCalledTimes(5)
})

it('aborts every active host request on stop, leaving no timers or streams running', async () => {
  vi.useFakeTimers()
  let opened = 0, closed = 0
  vi.stubGlobal('fetch', async (_url: string, options: RequestInit) => new Response(new ReadableStream({
    start(c) {
      opened++
      c.enqueue(block)
      options.signal!.addEventListener('abort', () => { closed++; c.error(options.signal!.reason) })
    }
  }), { headers: octets }))
  const controller = new AbortController()
  const task = measureRead(host, controller.signal, vi.fn())
  await vi.advanceTimersByTimeAsync(2000)
  expect(opened).toBe(4)
  controller.abort()
  await expect(task).rejects.toMatchObject({ name: 'AbortError' })
  expect(closed).toBe(opened)
  expect(vi.getTimerCount()).toBe(0)
})

it.each([true, false])('finishes steady or variable connections on the shared clock (steady %s)', async steady => {
  vi.useFakeTimers()
  let closed = 0
  vi.stubGlobal('fetch', async (_url: string, options: RequestInit) => new Response(new ReadableStream({
    start(c) {
      let i = 0
      const timer = setInterval(() => {
        // Three-second gaps guarantee an empty 1.25 s window regardless of alignment.
        if (steady || i++ % 12 === 0) c.enqueue(new Uint8Array(31250))
      }, 250)
      options.signal!.addEventListener('abort', () => {
        clearInterval(timer)
        closed++
        c.error(options.signal!.reason)
      })
    }
  }), { headers: octets }))
  const task = measureRead(host, new AbortController().signal, vi.fn())
  await vi.advanceTimersByTimeAsync(16000)
  const reading = await task
  expect(reading.phase).toBe(steady ? 'stable' : 'timed')
  expect(reading.seconds).toBe(steady ? 6.5 : 16)
  if (steady) expect(reading.speed).toBe(1)
  expect(closed).toBe(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('measures median HTTP ping without the warm-up and computes jitter in request order', async () => {
  vi.useFakeTimers()
  const delays = [125, 24, 14, 15, 10, 17]
  const request = vi.fn(async (url: string, options: RequestInit) => {
    expect(url).toBe('/api/speedtest/ping')
    expect(options).toMatchObject({ cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error' })
    vi.advanceTimersByTime(delays.shift()!)
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal('fetch', request)
  expect(await measurePing(host, new AbortController().signal)).toEqual({ ping: 15, jitter: 5.75 })
  expect(request).toHaveBeenCalledTimes(6)
  expect(vi.getTimerCount()).toBe(0)
})

it('times only the chosen CDN with single-byte GETs and never substitutes a server ping', async () => {
  vi.useFakeTimers()
  const file = { provider: 'r2' as const, bytes: 16 * MiB, urls: ['https://test.invalid/direct'] }
  const request = vi.fn(async (url: string, options: RequestInit) => {
    expect(url).toBe(file.urls[0])
    expect(options).toMatchObject({
      cache: 'no-store', mode: 'cors', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', headers: { Range: 'bytes=0-0' }
    })
    vi.advanceTimersByTime(21)
    return new Response(new Uint8Array(1), { status: 206, headers: { 'content-range': 'bytes 0-0/' + file.bytes } })
  })
  vi.stubGlobal('fetch', request)
  expect(await measurePing(file, new AbortController().signal)).toEqual({ ping: 21, jitter: 0 })
  request.mockResolvedValueOnce(new Response(null, { status: 416 }))
  expect(await measurePing(file, new AbortController().signal)).toBeUndefined()
  expect(request).toHaveBeenCalledTimes(7)
  expect(vi.getTimerCount()).toBe(0)
})

it('bounds idle latency sampling and responds to stop even during warm-up', async () => {
  vi.useFakeTimers()
  let closed = 0
  vi.stubGlobal('fetch', (_url: string, options: RequestInit) => new Promise((_resolve, reject) => {
    options.signal!.addEventListener('abort', () => { closed++; reject(options.signal!.reason) })
  }))
  const stop = new AbortController()
  const ping = measurePing(host, stop.signal)
  stop.abort()
  await expect(ping).rejects.toMatchObject({ name: 'AbortError' })
  const timeout = measurePing(host, new AbortController().signal)
  await vi.advanceTimersByTimeAsync(3000)
  expect(await timeout).toBeUndefined()
  expect(closed).toBe(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('keeps loaded probes out of throughput and finishes all requests on cancellation', async () => {
  vi.useFakeTimers()
  const controller = new AbortController()
  let open = 0
  const ping = vi.fn()
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    open++
    if (url.endsWith('/ping')) {
      if (ping.mock.calls.length === 0) {
        await new Promise(resolve => setTimeout(resolve, 40))
        open--
        return new Response(null, { status: 204 })
      }
      return new Promise((_resolve, reject) => {
        options.signal!.addEventListener('abort', () => { open--; reject(options.signal!.reason) })
      })
    }
    return new Response(new ReadableStream({
      start(c) {
        c.enqueue(block)
        options.signal!.addEventListener('abort', () => { open--; c.error(options.signal!.reason) })
      }
    }), { headers: octets })
  })
  const update = vi.fn()
  const task = measureRead(host, controller.signal, update, ping)
  await vi.advanceTimersByTimeAsync(100)
  expect(open).toBe(4)
  await vi.advanceTimersByTimeAsync(1100)
  expect(ping).toHaveBeenCalledWith(40)
  expect(update.mock.calls.at(-1)?.[0]).toMatchObject({ streams: 4, bytes: 16 * MiB })
  expect(open).toBe(5)
  controller.abort()
  await expect(task).rejects.toMatchObject({ name: 'AbortError' })
  expect(open).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

it('uses the entire capped transfer when it takes over 3.5 seconds', async () => {
  vi.useFakeTimers()
  let calls = 0
  vi.stubGlobal('fetch', async () => {
    const delay = calls++ === 0 ? 650 : 380
    await new Promise(resolve => setTimeout(resolve, delay))
    return new Response(new ReadableStream({ start(c) { c.enqueue(block); c.close() } }), { headers: octets })
  })
  const task = measureRead(host, new AbortController().signal, vi.fn())
  await vi.advanceTimersByTimeAsync(6000)
  const reading = await task
  expect(reading.phase).toBe('limit')
  expect(reading.seconds).toBeGreaterThan(3.5)
  expect(reading.speed).toBeCloseTo(128 * MiB * 8 / 1e6 / reading.seconds, 5)
  expect(vi.getTimerCount()).toBe(0)
})
