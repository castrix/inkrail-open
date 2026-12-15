// Existing offline readers must keep working if the transport isn't available yet.
try { importScripts('/baidu-transfer.js') } catch {}
const offlineShell = '/offline.html'
// Version the reader assets together. Book data stays in a separate, persistent cache.
const shellCache = 'inkrail-offline-shell-v4'
const readerAssets = ['/offline-books.js', '/offline-exports.js', '/offline.css']
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(shellCache)
  await cache.addAll([offlineShell, ...readerAssets].map(url => new Request(url, {cache:'reload'})))
  await self.skipWaiting()
})()))
self.addEventListener('activate', event => event.waitUntil(Promise.all([
  self.clients.claim(), caches.delete('inkrail-offline-shell-v1'), caches.delete('inkrail-offline-shell-v2'),
  caches.delete('inkrail-offline-shell-v3')
])))
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin === self.location.origin && event.request.method === 'GET' && readerAssets.includes(url.pathname)) {
    event.respondWith((async () => (await (await caches.open(shellCache)).match(url.pathname)) || fetch(event.request))())
    return
  }
  if (url.origin === self.location.origin && !url.pathname.startsWith('/api/') && event.request.mode === 'navigate' && event.request.method === 'GET') {
    event.respondWith((async () => {
      const shell = await (await caches.open(shellCache)).match(offlineShell)
      if (url.pathname === offlineShell && shell) return shell
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8000)
      try {
        const response = await fetch(event.request, {signal:controller.signal})
        return response.status >= 502 && shell ? shell : response
      } catch (error) {
        if (shell) return shell
        throw error
      } finally { clearTimeout(timer) }
    })())
    return
  }
  if (url.origin !== self.location.origin) return
  if (url.pathname === '/api/files' && url.searchParams.get('delivery') === 'baidu' &&
      event.request.method === 'GET' && !event.request.headers.has('range') && globalThis.InkrailBaidu) {
    event.respondWith(readFile(event.request, url))
    return
  }
  if (!url.searchParams.has('cloudZip') || url.searchParams.get('local') === '1') return
  const match = url.pathname.match(/^\/api\/manga\/pages\/([^/]+)\/(image|media)$/)
  if (match && ['GET','HEAD'].includes(event.request.method)) event.respondWith(
    readEntry(event.request, match[1], match[2]).catch(error => {
      if (url.searchParams.get('delivery') !== 'r2' || event.request.signal.aborted) throw error
      return fetch(event.request)
    })
  )
})

// WebKit reads the quoted filename on streamed responses. Headers accepts
// byte strings, so supply UTF-8 bytes there and a standard filename* as well.
function attachment(name) {
  const safe = name.replace(/[\x00-\x1f\x7f"\\/]/g, '_')
  const quoted = String.fromCharCode(...new TextEncoder().encode(safe))
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  return 'attachment; filename="' + quoted + '"; filename*=UTF-8\'\'' + encoded
}

async function readFile(request, url) {
  url.searchParams.set('transfer', '1')
  const response = await fetch(url, { cache: 'no-store', signal: request.signal })
  if (!response.ok) return response
  const { file } = await response.json()
  if (!file?.size || !file.urls?.length) return fetch(request)
  // A bounded stream avoids buffering an entire ZIP on the phone.
  const stream = globalThis.InkrailBaidu.open({
    urls: file.urls, bytes: file.size, size: file.size, signal: request.signal
  })
  return new Response(stream, { headers: {
    'Content-Type': 'application/octet-stream', 'Content-Length': String(file.size),
    'Content-Disposition': attachment(file.name),
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'
  } })
}

async function readEntry(request, id, kind) {
  const descriptor = await fetch('/api/archives/page/' + id + '/member', {cache:'no-store', signal:request.signal})
  if (!descriptor.ok) return descriptor
  const {member} = await descriptor.json()
  if (!member || (kind === 'image' && !member.contentType.startsWith('image/'))) return fetch(request)
  const range = request.headers.get('range')
  let start = 0, end = member.size - 1
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (match && (match[1] || match[2])) {
      start = match[1] ? Number(match[1]) : Math.max(0, member.size - Number(match[2]))
      end = match[1] && match[2] ? Math.min(end, Number(match[2])) : end
    } else start = -1
    if (start < 0 || end < start || start >= member.size) return new Response(null, {status:416, headers:{'Content-Range':'bytes */'+member.size}})
  }
  const headers = {'Content-Type':member.contentType, 'Content-Length':String(end-start+1), 'Cache-Control':'private, no-store','Accept-Ranges':'bytes'}
  if (range) headers['Content-Range'] = 'bytes '+start+'-'+end+'/'+member.size
  const init = {status:range ? 206 : 200, headers}
  if (request.method === 'HEAD' || !member.size) return new Response(null, init)
  const stored = member.method === 0
  const first = member.start + (stored ? start : 0)
  const last = member.start + (stored ? end : member.compressedSize-1)
  let body
  if (member.provider !== 'r2' && globalThis.InkrailBaidu && member.urls?.length && (kind === 'image' || last - first + 1 > 2 * 1024 * 1024)) {
    body = globalThis.InkrailBaidu.open({ urls: member.urls, start: first, bytes: last - first + 1, signal: request.signal })
  } else {
    const response = await fetch(member.url, {headers:{Range:'bytes='+first+'-'+last}, credentials:'omit',referrerPolicy:'no-referrer',signal:request.signal})
    if (response.status !== 206 || !response.body) {
      await response.body?.cancel()
      return member.provider === 'r2' ? fetch(request) : new Response('Baidu range unavailable',{status:502})
    }
    body = response.body
  }
  if (stored) return new Response(body,init)
  const plain = body.pipeThrough(new DecompressionStream('deflate-raw'))
  let offset = 0
  const slice = new TransformStream({ transform(chunk, controller) {
    const next = offset + chunk.length
    if (next > start && offset <= end) controller.enqueue(chunk.subarray(Math.max(0,start-offset), end-offset+1))
    offset = next
    if (offset > end) controller.terminate()
  }})
  return new Response(plain.pipeThrough(slice),init)
}
