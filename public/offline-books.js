// The online novel index and the standalone reader must write the same device copy.
const storeName = 'inkrail-saved-novels-v1'
const key = slug => '/__saved_novels__/' + encodeURIComponent(slug)

export function deviceStorageAvailable() {
  return window.isSecureContext && 'caches' in window && 'serviceWorker' in navigator
}

export async function savedCount(slug) {
  const copy = await (await caches.open(storeName)).match(key(slug))
  return Number(copy?.headers.get('x-count')) || 0
}

export async function readCopy(slug) {
  const copy = await (await caches.open(storeName)).match(key(slug))
  return copy && copy.json()
}

export async function removeCopy(slug) {
  await (await caches.open(storeName)).delete(key(slug))
  try { localStorage.removeItem('offline-position:' + slug) } catch { /* Private browsing. */ }
}

export async function savedBooks() {
  const cache = await caches.open(storeName)
  const rows = []
  // Only read the headers here. A single body can contain thousands of chapters.
  for (const request of await cache.keys()) {
    const copy = await cache.match(request)
    if (!copy) continue
    const slug = decodeURIComponent(new URL(request.url).pathname.split('/').pop())
    rows.push({
      slug, title: decodeURIComponent(copy.headers.get('x-title') || '') || slug,
      count: Number(copy.headers.get('x-count')), saved: Number(copy.headers.get('x-saved'))
    })
  }
  return rows
}

async function prepareReader() {
  // The app already registers the reader. Re-registering during a page
  // handoff can leave WebKit waiting for an activation that already happened.
  if (navigator.serviceWorker.controller?.scriptURL !== new URL('/archive-worker.js',location.origin).href) {
    const registration = await navigator.serviceWorker.register('/archive-worker.js')
    if (!registration.active) await navigator.serviceWorker.ready
  }
  const shell = await caches.open('inkrail-offline-shell-v4')
  // A browser can evict just the reader. Refill its cache even if the worker hasn't changed.
  const assets = ['/offline.html', '/offline-books.js', '/offline-exports.js', '/offline.css']
  if (!(await Promise.all(assets.map(url => shell.match(url)))).every(Boolean)) {
    await shell.addAll(assets.map(url => new Request(url, { cache: 'reload' })))
  }
}

export async function saveCopy(slug) {
  let timeout
  try {
    await Promise.race([
      prepareReader(),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(Error('Reader unavailable')), 15000)
      })
    ])
  } catch {
    throw Error('Could not set up the offline reader. Reconnect and try again.')
  } finally { clearTimeout(timeout) }

  const response = await fetch('/api/novels/' + encodeURIComponent(slug) + '/offline', {cache:'no-store'})
    .catch(() => { throw Error('Connect to Inkrail to save this novel.') })
  if (response.status === 409) {
    const { data } = await response.json()
    throw Error(data?.total !== undefined
      ? data.ready + ' of ' + data.total + ' chapters downloaded. Finish the download in Inkrail, then tap Save offline.'
      : 'Chapter text is missing. Download the missing chapters in Inkrail first.')
  }
  if (!response.ok) throw Error(response.status === 401 ? 'Sign in to Inkrail and try again.' : 'Could not download the novel. Reconnect and try again.')
  const book = await response.json()
  if (book.slug !== slug || !book.chapters?.length || book.chapters.some(c => !c.id || !c.paragraphs?.length))
    throw Error('The novel is incomplete. Try again while online.')
  const cache = await caches.open(storeName)
  // Replace atomically. A failed refresh must leave the previous local copy readable.
  await cache.put(key(slug), new Response(JSON.stringify(book), {headers:{
    'content-type':'application/json', 'x-title':encodeURIComponent(book.title),
    'x-count':String(book.chapters.length), 'x-saved':String(Date.now())
  }}))
  return book
}

export function saveError(error) {
  if (error.name === 'QuotaExceededError') return 'This device is full. Free some space, then try again.'
  if (error.name === 'SecurityError') return 'Allow website storage in this browser or download an EPUB.'
  return error.message || 'Could not save the novel. Try again while online.'
}

// Plain HTTP cannot rely on a service worker. Keep one small record per title
// so two tabs adding different novels never overwrite one another's lists.
const exportPrefix = 'inkrail-epub-export:'
export function prefersExport() {
  return location.protocol !== 'https:' || !deviceStorageAvailable()
}
export function inExportList(slug) {
  return localStorage.getItem(exportPrefix + slug) !== null
}
// Save the list synchronously so navigating away immediately is safe. The
// small keepalive POST can finish after navigation. Reopening the shelf also
// starts work for older entries and recovers from a lost request.
export function addExport({id, slug, title}) {
  localStorage.setItem(exportPrefix + slug, JSON.stringify({id,slug,title,added:Date.now()}))
  return ensureEpubs([slug], {retry:true, keepalive:true}).then(rows => rows[0]).catch(() => null)
}

export async function ensureEpubs(slugs, {retry = false, keepalive = false, signal} = {}) {
  if (typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function') {
    const timeout = AbortSignal.timeout(15000)
    signal = signal ? AbortSignal.any([signal, timeout]) : timeout
  }
  const response = await fetch('/api/library/epub-exports', {
    method:'POST', cache:'no-store', keepalive, signal,
    headers:{'content-type':'application/json'},
    body:JSON.stringify({slugs, retry})
  })
  if (!response.ok) throw Error(response.status === 401 ? 'Sign in to Inkrail.' : 'Couldn’t check export.')
  return response.json()
}

// Track bytes received by this device, separately from server-side packing.
// Keep a real download link on the row for browsers that require a user tap.
export function receiveEpub(url, signal, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('GET', url)
    request.responseType = 'blob'
    const cancel = () => request.abort()
    signal.addEventListener('abort', cancel, {once:true})
    // A slow mobile connection can take several minutes. Only time out when
    // the transfer stops making progress, regardless of the book size.
    let stalled = setTimeout(cancel, 45000)
    request.onloadend = () => {
      clearTimeout(stalled)
      signal.removeEventListener('abort', cancel)
    }
    request.onprogress = event => {
      clearTimeout(stalled)
      stalled = setTimeout(cancel, 45000)
      onProgress(event.loaded, event.lengthComputable ? event.total : 0)
    }
    request.onerror = request.onabort = () => reject(Error('Download interrupted.'))
    request.onload = () => {
      const file = request.response
      const size = Number(request.getResponseHeader('content-length'))
      if (request.status !== 200 || file?.type?.split(';')[0] !== 'application/epub+zip' || !file.size || (size && size !== file.size))
        return reject(Error('Download interrupted.'))
      resolve(file)
    }
    request.send()
  })
}
export function removeExport(slug) {
  localStorage.removeItem(exportPrefix + slug)
}
export function epubExports() {
  const rows = []
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(exportPrefix)) continue
    try {
      const row = JSON.parse(localStorage.getItem(key))
      if (row?.slug && key === exportPrefix + row.slug && typeof row.title === 'string') rows.push(row)
    } catch { /* Leave other titles usable if a record is damaged. */ }
  }
  return rows.sort((a,b) => b.added - a.added)
}
