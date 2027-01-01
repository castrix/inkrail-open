import { baiduImage, baiduPage } from './baidu-stream'
import { r2Delivery } from './delivery'
import { imageObjectUrl } from './image-object'
import { MAX_ARCHIVE_IMAGE_BYTES } from './reader-media'

export function cloudPage(src?: string | null) {
  return baiduPage(src) || (r2Delivery(src) && !!src?.includes('/image?'))
}

export function localImage(src: string) {
  return src.replace(/&cloudZip=1(?=&|$)/, '') + '&local=1'
}

export async function cloudImage(src: string, signal: AbortSignal) {
  if (!r2Delivery(src)) return baiduImage(src, signal).catch(() => src)
  try {
    const endpoint = src.includes('cloudZip=1') ? '/api/archives/page/' + src.split('/')[4] + '/member' : src + '&transfer=1'
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(15000)])
    const descriptor = await fetch(endpoint, { cache: 'no-store', mode: 'same-origin', signal: timeout })
    if (!descriptor.ok) return localImage(src)
    const data = await descriptor.json()
    const zip = !!data.member
    const file = data.member || data.file
    if (file?.provider !== 'r2' || !file.url) return localImage(src)
    // Native image decoding avoids buffering full Webtoon pages in JS.
    if (!zip) return file.url as string
    const { start, compressedSize, size, contentType, method } = file
    const limit = MAX_ARCHIVE_IMAGE_BYTES
    if (![start, compressedSize, size].every(Number.isSafeInteger) || start < 0 || size <= 0 || size > limit ||
        compressedSize <= 0 || compressedSize > limit || ![0, 8].includes(method) ||
        !/^image\/(jpeg|png|gif|webp|avif)$/i.test(contentType)) return localImage(src)
    const last = start + compressedSize - 1
    const part = await fetch(file.url, {
      headers: { Range: 'bytes=' + start + '-' + last }, credentials: 'omit',
      referrerPolicy: 'no-referrer', signal: timeout
    })
    if (part.status !== 206 || !part.body ||
        !part.headers.get('content-range')?.startsWith('bytes ' + start + '-' + last + '/')) {
      await part.body?.cancel()
      return localImage(src)
    }
    const stream = method === 8 ? part.body.pipeThrough(new DecompressionStream('deflate-raw')) : part.body
    return await imageObjectUrl(stream, file, timeout)
  } catch {
    signal.throwIfAborted()
    return localImage(src)
  }
}
