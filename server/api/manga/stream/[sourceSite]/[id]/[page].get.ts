import { deliveryFor, redirectDownload } from '~/server/services/cloud-delivery'
import { sourceCdnUrl } from '~/server/services/baidu-cdn'
import { z } from 'zod'
import { galleryRoute, mangaStreamImage, mangaStreamPage } from '~/server/services/manga-stream'
import { acceptsWebp } from '~/server/services/source-cover-images'
import { isBridgeSource } from '~/shared/utils/tachiyomi'
import { sourceAsset } from '~/server/services/extensions'

export default defineEventHandler(async (event) => {
  const route = galleryRoute.extend({ page: z.coerce.number().int().min(1) }).parse({
    sourceSite: getRouterParam(event, 'sourceSite'), id: getRouterParam(event, 'id'), page: getRouterParam(event, 'page')
  })
  const chapter = z.string().regex(/^[1-9]\d{0,18}$/).optional().parse(getQuery(event).chapter)
  const { metadata, page } = await mangaStreamPage(route.sourceSite, route.id, route.page, chapter)
  const thumbnail = ['1', 'true'].includes(String(getQuery(event).thumbnail || ''))
  const imageUrl = thumbnail ? page.thumbnailUrl : page.sourceUrl
  const delivery = await deliveryFor(event)
  if (delivery.cdn && delivery.provider === 'baidu') {
    const link = await sourceCdnUrl(JSON.stringify([route, thumbnail, chapter]), imageUrl, async () => {
      try { return await sourceAsset(route.sourceSite, imageUrl, metadata.sourceUrl) }
      catch (error) { if (!thumbnail) throw error; return sourceAsset(route.sourceSite, page.sourceUrl, metadata.sourceUrl) }
    })
    return redirectDownload(event, link)
  }
  if (thumbnail && !isBridgeSource(route.sourceSite)) setHeader(event, 'vary', 'Accept')
  const { binary, contentType } = await mangaStreamImage(route, metadata.sourceUrl, page, thumbnail, acceptsWebp(getHeader(event, 'accept')))
  setHeader(event, 'content-type', contentType)
  setHeader(event, 'cache-control', 'private, max-age=3600')
  return binary
})
