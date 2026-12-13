import { baiduSettings } from '~/server/services/baidu-sync'
import { redirectToBaidu, sourceCdnUrl } from '~/server/services/baidu-cdn'
import { fetchSourceMetadata } from '~/server/services/sources'
import { sourceAsset } from '~/server/services/extensions'
import { cachedCoverImage } from '~/server/services/source-cover-images'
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
  if ((await baiduSettings()).cdn) return redirectToBaidu(event, await sourceCdnUrl(JSON.stringify([source, id, 'cover']), url, load))
  const referer = cached?.referer || metadata?.sourceUrl
  const image = await cachedCoverImage(JSON.stringify([source, id, url, referer]), async () => {
    const binary = await load()
    const sharp = (await import('sharp')).default
    const info = await sharp(binary).metadata()
    return { binary, contentType: `image/${info.format || 'jpeg'}` }
  })
  setHeader(event, 'content-type', image.contentType)
  setHeader(event, 'cache-control', 'private, max-age=300')
  return image.binary
})
