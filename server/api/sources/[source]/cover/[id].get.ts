import { deliveryFor, redirectDownload } from '~/server/services/cloud-delivery'
import { sourceCdnUrl } from '~/server/services/baidu-cdn'
import { fetchSourceMetadata } from '~/server/services/sources'
import { sourceAsset } from '~/server/services/extensions'
import { cachedCoverImage, cachedPreviewImage, acceptsWebp } from '~/server/services/source-cover-images'
import { isBridgeSource } from '~/shared/utils/tachiyomi'
import { sourceCover } from '~/server/services/source-cover-cache'
export default defineEventHandler(async event => {
  const source = getRouterParam(event, 'source')!, id = getRouterParam(event, 'id')!
  const cached = sourceCover(source, id)
  const metadata = cached?.url ? undefined : await fetchSourceMetadata(source, id)
  const url = cached?.url || metadata?.coverUrl || metadata?.pages[0]?.thumbnailUrl
  if (!url) throw createError({ statusCode: 404, statusMessage: 'No cover' })
  const load = async () => {
    try { return await sourceAsset(source, url, cached?.referer || metadata?.sourceUrl) }
    catch (error) {
      // Listings sometimes omit the referer. Only fetch a full title if its
      // image host actually requires that missing information.
      if (!cached || cached.referer) throw error
      const details = await fetchSourceMetadata(source, id)
      return sourceAsset(source, details.coverUrl || url, details.sourceUrl)
    }
  }
  const delivery = await deliveryFor(event)
  if (delivery.cdn && delivery.provider === 'baidu') return redirectDownload(event, await sourceCdnUrl(JSON.stringify([source, id, 'cover']), url, load))
  const referer = cached?.referer || metadata?.sourceUrl
  const preview = !isBridgeSource(source) && getQuery(event).thumb === '1'
  if (preview) setHeader(event, 'vary', 'Accept')
  const cache = preview && acceptsWebp(getHeader(event, 'accept')) ? cachedPreviewImage : cachedCoverImage
  const image = await cache(JSON.stringify([source, id, url, referer]), async () => {
    const binary = await load()
    const sharp = (await import('sharp')).default
    const info = await sharp(binary).metadata()
    return { binary, contentType: `image/${info.format || 'jpeg'}` }
  })
  setHeader(event, 'content-type', image.contentType)
  setHeader(event, 'cache-control', 'private, max-age=300')
  return image.binary
})
