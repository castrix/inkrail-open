import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { deliveryFor } from '~/server/services/cloud-delivery'
import { galleryRoute, mangaStreamImage, mangaStreamMetadata } from '~/server/services/manga-stream'
import { acceptsWebp } from '~/server/services/source-cover-images'
import { galleryBatchSize } from '~/shared/utils/gallery-thumbnails'

// One same-book request shares a single HTTP/1.1 connection. Resolve all URLs
// from the installed source and send the fastest image first, even if page 1 hangs.
export default defineEventHandler(async event => {
  const route = galleryRoute.parse({ sourceSite: getRouterParam(event, 'sourceSite'), id: getRouterParam(event, 'id') })
  const query = getQuery(event).pages
  const pages = typeof query === 'string' ? query.split(',').map(Number) : []
  if (pages.length < 2 || pages.length > galleryBatchSize || new Set(pages).size !== pages.length ||
      pages.some(n => !Number.isSafeInteger(n) || n < 1)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid gallery positions' })
  }
  setHeader(event, 'cache-control', 'private, no-store, no-transform')
  const delivery = await deliveryFor(event)
  // Baidu supplies a separate browser redirect for each image.
  if (delivery.cdn && delivery.provider === 'baidu') return sendNoContent(event)
  const metadata = await mangaStreamMetadata(route.sourceSite, route.id)
  const webp = acceptsWebp(getHeader(event, 'accept'))
  setHeader(event, 'content-type', 'application/octet-stream')
  setHeader(event, 'x-content-type-options', 'nosniff')
  setHeader(event, 'x-accel-buffering', 'no')

  async function* frames() {
    if (event.node.res.destroyed) return
    const ready: { index: number, data?: Buffer }[] = []
    const pending = new Map(pages.map((position, index) => {
      const page = metadata.pages.find(item => item.position === position)
      const image = page ? mangaStreamImage(route, metadata.sourceUrl, page, true, webp) : Promise.resolve(null)
      return [index, image.then(
        result => ready.push({ index, data: result?.binary }),
        () => ready.push({ index })
      )]
    }))
    while (pending.size && !event.node.res.destroyed) {
      await Promise.race(pending.values())
      // WebKit can hold the tail of a burst of tiny writes until the next
      // image arrives. Flush previews that finish together as one chunk.
      if (ready.length < pending.size) await delay(10)
      if (event.node.res.destroyed) return
      const chunks: Buffer[] = []
      let bytes = 0
      for (const { index, data } of ready.splice(0)) {
        pending.delete(index)
        // Slot byte, big-endian payload length (zero means unavailable), image.
        const header = Buffer.alloc(5)
        header[0] = index
        header.writeUInt32BE(data?.length || 0, 1)
        chunks.push(header)
        if (data?.length) chunks.push(data)
        bytes += header.length + (data?.length || 0)
      }
      // A source without thumbnails may send large originals. Avoid copying them.
      if (bytes > 512 * 1024) yield* chunks
      else yield Buffer.concat(chunks, bytes)
    }
  }
  return sendStream(event, Readable.from(frames(), { objectMode: false }))
})
