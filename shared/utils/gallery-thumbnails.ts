import { rasterContentType } from './raster-format'

// Bound each request to two phone rows. Other visible rows can stream at the
// same time, while the browser still has room for navigation and API calls.
export const galleryBatchSize = 6
export const thumbnailAccept = 'image/avif,image/webp,image/*,*/*;q=0.8'

export function galleryPreview(url: string) {
  const match = /^\/api\/manga\/stream\/([^/?#]+\/[^/?#]+)\/([1-9]\d*)\?thumbnail=1$/.exec(url)
  if (match) return { path: '/api/manga/previews/' + match[1], position: Number(match[2]) }
}

// Fetch chunks can split a header or contain several completed images. Only
// assemble the current frame, and deliver it without waiting for the others.
export async function streamPreviews(path: string, pages: number[], signal: AbortSignal, receive: (index: number, image: Blob | null) => void) {
  const response = await fetch(path + '?pages=' + pages.join(','), {
    signal, priority: 'low', mode: 'same-origin', redirect: 'error', headers: { accept: thumbnailAccept }
  })
  if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('application/octet-stream')) {
    await response.body?.cancel()
    throw new Error('Use individual previews')
  }
  const reader = response.body.getReader()
  let chunk = new Uint8Array(0)
  async function read(size: number) {
    const buffer = new Uint8Array(size)
    let offset = 0
    while (offset < size) {
      if (!chunk.length) {
        const { value, done } = await reader.read()
        if (done) throw new Error('Incomplete gallery preview')
        chunk = value
      }
      const take = Math.min(chunk.length, size - offset)
      buffer.set(chunk.subarray(0, take), offset)
      offset += take
      chunk = chunk.subarray(take)
    }
    return buffer
  }
  const seen = new Set<number>()
  try {
    while (seen.size < pages.length) {
      const header = new DataView((await read(5)).buffer)
      const index = header.getUint8(0)
      const length = header.getUint32(1)
      if (index >= pages.length || seen.has(index) || length > 64 * 1024 * 1024) throw new Error('Invalid gallery preview')
      seen.add(index)
      const data = await read(length)
      signal.throwIfAborted()
      receive(index, length ? new Blob([data], { type: rasterContentType(data, 'image/jpeg') }) : null)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
