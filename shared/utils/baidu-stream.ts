import { r2Delivery } from './delivery'
import { imageObjectUrl } from './image-object'
import { MAX_ARCHIVE_IMAGE_BYTES } from './reader-media'

type Options = {
  urls: string[]
  start?: number
  bytes: number
  size?: number
  signal?: AbortSignal
  onBytes?: (count: number) => void
  lanes?: number
  nativeImage?: boolean
}
type Transfer = { open: (options: Options) => ReadableStream<Uint8Array<ArrayBuffer>> }

let engine: Promise<Transfer> | undefined
let lastUse = 0
const edgeKey = 'inkrail-baidu-edge'
const validEdge = /^[a-z0-9-]+\.baidupcs\.com$/
function loadEngine() {
  // Use the very same transfer engine as the classic archive service worker.
  const src = '/baidu-transfer.js'
  return engine ||= import(/* @vite-ignore */ src)
    .then(() => (globalThis as typeof globalThis & { InkrailBaidu: Transfer }).InkrailBaidu)
    .catch(error => { engine = undefined; throw error })
}

// Overlap loading the local module and opening the last edge connection with
// the metadata request. Only run for a requested Baidu transfer. The tab
// remembers the hostname alone, never the signed path or query.
export function prepareBaidu() {
  if (typeof window === 'undefined') return
  void loadEngine().catch(() => {})
  const now = Date.now()
  if (now - lastUse < 45_000) return
  lastUse = now
  try {
    const host = sessionStorage.getItem(edgeKey)
    if (!host || !validEdge.test(host) || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return
    const link = document.createElement('link')
    link.rel = 'preconnect'
    link.crossOrigin = 'anonymous'
    link.href = 'https://' + host
    document.head.appendChild(link)
    setTimeout(() => link.remove(), 15_000)
  } catch { /* Storage is optional in private browsing. */ }
}

export async function baiduStream(options: Options) {
  const stream = (await loadEngine()).open(options)
  try {
    const host = new URL(options.urls[0]!).hostname
    if (validEdge.test(host) && sessionStorage.getItem(edgeKey) !== host) sessionStorage.setItem(edgeKey, host)
  } catch { /* No persistent storage required. */ }
  return stream
}

export function baiduDelivery(src?: string | null) {
  return !!src && !r2Delivery(src) && /^\/api\/manga\/pages\/[^/?#]+\/(?:image|media)\?/.test(src) && /[?&](?:delivery=baidu|cloudZip=1)(?:&|$)/.test(src)
}

export function baiduPage(src?: string | null) {
  return baiduDelivery(src) && !!src?.includes('/image?')
}

// The phone may use plain HTTP, where service workers are unavailable. Read
// ZIP members from the original archive there too, without republishing them.
export async function baiduImage(src: string, signal: AbortSignal) {
  prepareBaidu()
  const zip = src.includes('cloudZip=1')
  const endpoint = zip ? '/api/archives/page/' + src.split('/')[4] + '/member' : src + '&transfer=1'
  const result = await fetch(endpoint, { signal, cache: 'no-store', mode: 'same-origin' })
  if (!result.ok) return src
  const data = await result.json()
  const file = zip ? data.member : data.file
  const limit = zip ? MAX_ARCHIVE_IMAGE_BYTES : 32 * 1024 * 1024
  if (!file?.urls?.length || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > limit ||
      !/^image\/(jpeg|png|gif|webp|avif)$/i.test(file.contentType)) return src
  const size = zip ? file.compressedSize : file.size
  if (!Number.isSafeInteger(size) || size < 1 || size > limit || (zip && ![0, 8].includes(file.method))) return src
  const inflate = zip && file.method === 8 ? new DecompressionStream('deflate-raw') : undefined
  const stream = await baiduStream({ urls: file.urls, start: zip ? file.start : 0, bytes: size, size: zip ? undefined : size, signal, nativeImage: !zip })
  try {
    return await imageObjectUrl(inflate ? stream.pipeThrough(inflate) : stream, file, signal)
  } catch (error) {
    signal.throwIfAborted()
    if (!zip && error instanceof Error && error.name === 'BaiduImageFallback') return src + '&alternate=1'
    throw error
  }
}

// A service worker can stream directly into the download manager on HTTPS.
// For plain HTTP, buffer only modest files and leave larger ones to the browser.
export async function baiduFile(href: string, signal: AbortSignal, progress: (ratio: number) => void) {
  prepareBaidu()
  const endpoint = new URL(href, location.origin)
  endpoint.searchParams.set('transfer', '1')
  const response = await fetch(endpoint, { signal, cache: 'no-store', mode: 'same-origin' })
  if (!response.ok) return
  const { file } = await response.json()
  if (!file?.urls?.length || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 32 * 1024 * 1024) return
  let loaded = 0
  const stream = await baiduStream({
    urls: file.urls, bytes: file.size, size: file.size, signal,
    onBytes: n => { loaded += n; progress(loaded / file.size) }
  })
  const data = await new Response(stream, { headers: { 'Content-Type': 'application/octet-stream' } }).blob()
  signal.throwIfAborted()
  if (data.size !== file.size) return
  return URL.createObjectURL(data)
}
