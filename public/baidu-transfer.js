// Shared by the reader, the download speed test and the ZIP service worker.
// The server provides signed URLs. The browser reads the bytes from Baidu.
;(() => {
  const MiB = 1024 * 1024
  const health = new Map()
  const waiting = []
  let active = 0
  // One budget across all open books, thumbnails and preloaded pages.
  async function limited(task, signal) {
    signal.throwIfAborted()
    if (active < 8) active++
    else await new Promise((resolve, reject) => {
      const admit = () => { signal.removeEventListener('abort', cancel); resolve() }
      const cancel = () => {
        const index = waiting.indexOf(admit)
        if (index !== -1) waiting.splice(index, 1)
        reject(signal.reason)
      }
      waiting.push(admit)
      signal.addEventListener('abort', cancel, { once: true })
    })
    try {
      signal.throwIfAborted()
      return await task()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }
  function destinations(urls) {
    const hosts = new Map()
    for (const href of urls) {
      let url
      try { url = new URL(href) } catch { continue }
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !/^[a-z0-9-]+\.baidupcs\.com$/.test(url.hostname)) continue
      if (hosts.has(url.hostname)) continue
      let state = health.get(url.hostname)
      if (!state) {
        state = { cooldown: 0 }
        health.set(url.hostname, state)
      }
      hosts.set(url.hostname, { href, state })
    }
    if (!hosts.size) throw new Error('No usable Baidu download link.')
    return [...hosts.values()]
  }

  // Each request has its own stall timer. Retrying a partly received range
  // resumes at the first missing byte, preserving useful work and byte counts.
  function nativeFallback() {
    return Object.assign(new Error('Try the alternate image server.'), { name: 'BaiduImageFallback' })
  }
  async function readPart(routes, first, last, file, signal, onBytes) {
    // Some edges serve <img> normally but disallow cross-origin range reads.
    // A small standalone page can use the other signed edge natively instead
    // of waiting for the same stalled connection again. ZIPs still need ranges.
    if (file.nativeImage && routes[0].state.cooldown > Date.now()) throw nativeFallback()
    const data = new Uint8Array(last - first + 1)
    let filled = 0
    const used = new Set()
    // Keep warm connections on Baidu's first working edge. Even one slow
    // sibling can hold up an otherwise complete multi-range file.
    const score = ({ state }) => state.cooldown > Date.now() ? 1 : 0
    for (let attempt = 0; attempt < Math.min(3, routes.length + 1); attempt++) {
      signal.throwIfAborted()
      const eligible = routes.filter(route => !used.has(route))
      const target = (eligible.length ? eligible : routes).sort((a, b) => score(a) - score(b))[0]
      used.add(target)
      const { state } = target
      const controller = new AbortController()
      const abort = () => controller.abort()
      signal.addEventListener('abort', abort, { once: true })
      const position = first + filled
      let timer
      let fatal = false
      const reset = () => {
        clearTimeout(timer)
        timer = setTimeout(abort, file.nativeImage && !filled ? 3500 : 9000)
      }
      try {
        reset()
        const response = await fetch(target.href, {
          headers: { Range: 'bytes=' + position + '-' + last },
          signal: controller.signal, mode: 'cors', cache: 'no-store',
          credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error'
        })
        const expected = last - position + 1
        const length = response.headers.get('Content-Length')
        const range = response.headers.get('Content-Range')
        const tag = response.headers.get('ETag')
        if (response.status !== 206 || !response.body) {
          fatal = [401, 403, 404, 429].includes(response.status)
          throw new Error('Baidu range request failed (HTTP ' + response.status + ').')
        }
        // Content-Range isn't always CORS-exposed. In that case check the
        // actual byte count, exposed Content-Length and ETag instead.
        const match = range && /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(range)
        if ((length !== null && Number(length) !== expected) ||
            (range && (!match || Number(match[1]) !== position || Number(match[2]) !== last ||
              (file.size && Number(match[3]) !== file.size))) ||
            (tag && file.tag && tag !== file.tag)) {
          fatal = true
          throw new Error('Baidu returned a different file or range.')
        }
        if (tag) file.tag = tag
        const reader = response.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (value.byteLength > data.length - filled) {
            fatal = true
            throw new Error('Baidu returned too many bytes.')
          }
          data.set(value, filled)
          filled += value.byteLength
          if (value.byteLength) { reset(); onBytes?.(value.byteLength) }
        }
        if (filled !== data.length) throw new Error('Incomplete range.')
        state.cooldown = 0
        return data
      } catch (error) {
        controller.abort()
        signal.throwIfAborted()
        if (fatal) throw error
        if (filled === data.length) throw new Error('Incomplete Baidu response.')
        state.cooldown = Date.now() + 30000
        if (file.nativeImage && !filled) throw nativeFallback()
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
      }
    }
    throw new Error('Baidu could not complete the range. Try again.')
  }

  function open({ urls, start = 0, bytes, size, signal, onBytes, lanes = 8, nativeImage = false }) {
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(bytes) || bytes < 1 ||
        !Number.isSafeInteger(start + bytes) || (size && start + bytes > size)) throw new Error('Invalid Baidu range.')
    if (!Number.isFinite(lanes)) throw new Error('Invalid Baidu concurrency.')
    const routes = destinations(urls)
    const file = { size, tag: '', nativeImage: nativeImage && routes.length > 1 && !start && size === bytes && bytes <= 2 * MiB }
    const width = Math.min(8, Math.max(1, Math.floor(lanes)), Math.ceil(bytes / (2 * MiB)))
    const part = Math.min(2 * MiB, Math.ceil(bytes / width))
    const stop = new AbortController()
    const abort = () => stop.abort()
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
    const queue = []
    // A stalled first range should not leave all the other lanes idle.
    // At most two extra pieces (4 MiB) can wait behind a slow reader.
    const capacity = width + Math.min(2, width - 1)
    let offset = 0, running = 0, failure
    const finish = () => {
      signal?.removeEventListener('abort', abort)
      stop.abort()
      queue.length = 0
    }
    function fill() {
      while (!stop.signal.aborted && offset < bytes && queue.length < capacity && running < width) {
        const first = start + offset
        offset = Math.min(offset + part, bytes)
        const last = start + offset - 1
        running++
        const task = limited(() => readPart(routes, first, last, file, stop.signal, onBytes), stop.signal)
        queue.push(task.then(data => {
          running--
          fill()
          return data
        }, error => {
          // Observe out-of-order failures immediately. In particular, stop
          // all siblings on a rate limit instead of waiting for the head.
          failure ||= error
          stop.abort()
        }))
      }
    }
    return new ReadableStream({
      async pull(controller) {
        fill()
        const data = await queue[0]
        queue.shift()
        if (!data || stop.signal.aborted) {
          finish()
          controller.error(failure || new DOMException('Cancelled', 'AbortError'))
          return
        }
        controller.enqueue(data)
        if (!queue.length && offset === bytes) { finish(); controller.close() }
        else fill()
      },
      cancel: finish
    })
  }
  globalThis.InkrailBaidu = { open }
})()
