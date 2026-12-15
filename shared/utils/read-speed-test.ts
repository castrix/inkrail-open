import { baiduStream } from './baidu-stream'
import { downloadEstimate, type SpeedSample } from './download-estimate'

export type CdnProbe = { provider: 'r2' | 'baidu', urls: string[], bytes: number }
export type ReadProbe = CdnProbe | { provider: 'inkrail' }
export type ReadSample = {
  speed: number, bytes: number, seconds: number, firstByte: number, streams: number,
  phase: 'warmup' | 'measuring' | 'stable' | 'limit' | 'timed'
}
const MiB = 1024 ** 2
export const readLimitMiB = 128
const cap = readLimitMiB * MiB
export const readLimitSeconds = 16
const duration = readLimitSeconds * 1000
const stalled = 7000

async function readRange(file: ReadProbe, start: number, bytes: number, signal: AbortSignal, progress: (bytes: number) => void) {
  let stream: ReadableStream<Uint8Array>
  if (file.provider === 'inkrail') {
    const response = await fetch('/api/speedtest/download?bytes=' + bytes + '&stream=' + start, {
      signal, cache: 'no-store', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer'
    })
    const length = response.headers.get('content-length')
    if (response.status !== 200 || !response.body || response.headers.get('content-type')?.split(';')[0] !== 'application/octet-stream' ||
        (length !== null && Number(length) !== bytes)) {
      await response.body?.cancel()
      throw new Error('Invalid Inkrail test download.')
    }
    stream = response.body
  } else if (file.provider === 'baidu') {
    // Use the reader's retry and host selection logic. The test sets concurrency.
    stream = await baiduStream({ urls: file.urls, size: file.bytes, start, bytes, signal, lanes: 1, onBytes: progress })
  } else {
    const end = start + bytes - 1
    const response = await fetch(file.urls[0]!, {
      headers: { Range: 'bytes=' + start + '-' + end }, signal, cache: 'no-store',
      mode: 'cors', redirect: 'error', referrerPolicy: 'no-referrer', credentials: 'omit'
    })
    if (response.status !== 206 || !response.body ||
        response.headers.get('content-range') !== 'bytes ' + start + '-' + end + '/' + file.bytes) {
      await response.body?.cancel()
      throw new Error('The CDN did not return the requested range.')
    }
    stream = response.body
  }
  const reader = stream.getReader()
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > bytes) {
        await reader.cancel()
        throw new Error('Unexpected test response size.')
      }
      if (file.provider !== 'baidu' && value.byteLength) progress(value.byteLength)
    }
  } finally { reader.releaseLock() }
  if (total !== bytes) throw new Error('Incomplete test read.')
}

export type HttpLatency = { ping: number, jitter: number }

function median(values: number[]) {
  const ordered = [...values].sort((a, b) => a - b)
  const middle = Math.floor(ordered.length / 2)
  return (ordered[middle]! + ordered[ordered.length - 1 - middle]!) / 2
}

// Time the browser's round trip to the actual destination. Signed CDN links
// are GET-only. A one-byte range exercises the same CORS and delivery path.
async function pingOnce(file: ReadProbe, signal: AbortSignal) {
  signal.throwIfAborted()
  const start = performance.now()
  if (file.provider === 'inkrail') {
    const response = await fetch('/api/speedtest/ping', {
      signal, cache: 'no-store', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer'
    })
    if (response.status !== 204) {
      await response.body?.cancel()
      throw new Error('Invalid Inkrail ping.')
    }
  } else {
    await readRange(file, 0, 1, signal, () => {})
  }
  return performance.now() - start
}

export async function measurePing(file: ReadProbe, signal: AbortSignal): Promise<HttpLatency | undefined> {
  signal.throwIfAborted()
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const timeout = setTimeout(cancel, 3000)
  const times: number[] = []
  signal.addEventListener('abort', cancel, { once: true })
  try {
    // Discard connection setup and TLS negotiation. Jitter is the mean
    // absolute change between consecutive requests in chronological order.
    await pingOnce(file, controller.signal)
    for (let i = 0; i < 5; i++) times.push(await pingOnce(file, controller.signal))
  } catch {
    // A provider may reject tiny ranges. A ping failure must never substitute
    // a local result or prevent measuring the regular download.
    signal.throwIfAborted()
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', cancel)
    cancel()
  }
  signal.throwIfAborted()
  if (times.length < 3) return
  const change = times.slice(1).reduce((sum, ms, i) => sum + Math.abs(ms - times[i]!), 0)
  return { ping: median(times), jitter: change / (times.length - 1) }
}

// Link preparation and idle ping are outside the throughput clock.
// Reserve ranges before fetching so even simultaneous reads respect the cap.
export async function measureRead(
  file: ReadProbe, signal: AbortSignal, update: (reading: ReadSample) => void,
  onLoadedPing?: (ms: number) => void
) {
  signal.throwIfAborted()
  if (file.provider !== 'inkrail' && (!file.urls.length || !Number.isSafeInteger(file.bytes) || file.bytes < MiB)) throw new Error('Invalid test file.')
  const sourceSize = file.provider === 'inkrail' ? cap : file.bytes
  const chunk = file.provider === 'baidu' ? 2 * MiB : 4 * MiB
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal.addEventListener('abort', cancel, { once: true })
  const pending = new Set<Promise<void>>()
  const samples: SpeedSample[] = [{ ms: 0, bytes: 0 }]
  const started = performance.now()
  let received = 0, allocated = 0, streams = 0, lastGrowth = 0, firstByte = 0, lastByte = started
  let complete: ReadSample | undefined, failure: unknown
  let scaledEarly = false
  const loaded: number[] = []
  let probing: Promise<void> | undefined, nextProbe = 200
  function probeUnderLoad(ms: number) {
    if (!onLoadedPing || probing || !received || ms < nextProbe || loaded.length >= 5) return
    nextProbe = ms + 650
    probing = pingOnce(file, controller.signal).then(elapsed => {
      if (controller.signal.aborted) return
      loaded.push(elapsed)
      onLoadedPing(median(loaded))
    }).catch(() => { nextProbe = Infinity }).finally(() => { probing = undefined })
  }
  function progress(amount: number) {
    if (controller.signal.aborted) return
    lastByte = performance.now()
    if (!received) firstByte = lastByte - started
    received += amount
    const ms = Math.max(1, lastByte - started)
    // A fast device can finish the entire sample in less than a second.
    // Ramp from observed bytes instead of waiting 500 ms per extra stream.
    if (!scaledEarly && received >= MiB) {
      scaledEarly = true
      grow(ms, received * 8 / (ms * 1000))
    }
    if (ms < 1000 && received < cap && ms - samples.at(-1)!.ms >= 80) sample()
  }
  async function read() {
    while (!controller.signal.aborted && allocated < cap) {
      const start = allocated % sourceSize
      const size = Math.min(chunk, sourceSize - start, cap - allocated)
      allocated += size
      await readRange(file, start, size, controller.signal, progress)
    }
  }
  function addStream(ms: number) {
    streams++
    lastGrowth = ms
    const task = read().catch(error => {
      if (!controller.signal.aborted) { failure = error; cancel() }
    }).finally(() => pending.delete(task))
    pending.add(task)
  }
  function grow(ms: number, rate: number) {
    const target = rate >= 50 ? 4 : rate >= 12 ? 3 : rate >= 2 ? 2 : 1
    while (streams < target && allocated < cap && !controller.signal.aborted) addStream(ms)
  }
  function sample(atCap = false) {
    if (controller.signal.aborted) return
    const now = performance.now(), ms = Math.max(1, now - started)
    if (now - lastByte >= stalled) {
      failure = new Error('The connection stopped sending data.')
      cancel()
      return
    }
    if (samples.at(-1)!.ms === ms) samples.pop()
    samples.push({ ms, bytes: received })
    const { live, sustained, stable } = downloadEstimate(samples)
    const finished = atCap || ms >= duration || (stable && ms - lastGrowth >= 4000)
    const snapshot: ReadSample = {
      // Use the same full-transfer average for every size-capped run, even
      // when one connection finishes just above the estimator's warm-up cutoff.
      speed: atCap ? received * 8 / (ms * 1000) : finished ? sustained : live,
      seconds: ms / 1000, bytes: received, streams, firstByte,
      phase: atCap ? 'limit' : finished ? stable ? 'stable' : 'timed' : ms < 1500 ? 'warmup' : 'measuring'
    }
    if (finished) {
      complete = snapshot
      cancel()
    } else {
      if (ms - lastGrowth >= 250) grow(ms, live)
      probeUnderLoad(ms)
    }
    update(snapshot)
  }
  const timer = setInterval(sample, 250)
  try {
    addStream(0)
    while (pending.size) await Promise.all([...pending])
    signal.throwIfAborted()
    if (failure) throw failure
    if (!complete && received === cap) sample(true)
    if (failure) throw failure
    if (!complete || !Number.isFinite(complete.speed) || complete.speed <= 0) throw new Error('No test data received.')
    return complete
  } finally {
    clearInterval(timer)
    cancel()
    signal.removeEventListener('abort', cancel)
    await probing
  }
}
