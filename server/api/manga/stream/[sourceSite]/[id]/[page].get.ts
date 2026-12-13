import { baiduSettings } from '~/server/services/baidu-sync'
import { redirectToBaidu, sourceCdnUrl } from '~/server/services/baidu-cdn'
import { z } from 'zod'
import { mangaStreamPage } from '~/server/services/manga-stream'
import { cachedCoverImage } from '~/server/services/source-cover-images'
import { sourceAsset } from '~/server/services/extensions'
import { imageContentType } from '~/server/utils/image-format'

export default defineEventHandler(async (event) => {
  const route = z.object({
    sourceSite: z.string().regex(/^[a-z][a-z0-9.-]{0,79}$/), id: z.string().min(1).max(500), page: z.coerce.number().int().min(1)
  }).parse({ sourceSite: getRouterParam(event, 'sourceSite'), id: getRouterParam(event, 'id'), page: getRouterParam(event, 'page') })
  const { metadata, page } = await mangaStreamPage(route.sourceSite, route.id, route.page)
  const thumbnail = ['1', 'true'].includes(String(getQuery(event).thumbnail || ''))
  let imageUrl = thumbnail ? page.thumbnailUrl : page.sourceUrl
  const headers = { referer: metadata.sourceUrl, accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' }
  if ((await baiduSettings()).cdn) {
    const link = await sourceCdnUrl(JSON.stringify([route, thumbnail]), imageUrl, async () => {
      try { return await sourceAsset(route.sourceSite, imageUrl, headers.referer) }
      catch (error) { if (!thumbnail) throw error; return sourceAsset(route.sourceSite, page.sourceUrl, headers.referer) }
    })
    return redirectToBaidu(event, link)
  }
  async function loadImage() {
    let binary: Buffer
    try { binary = await sourceAsset(route.sourceSite, imageUrl, headers.referer) }
    catch (error) {
      if (!thumbnail || imageUrl === page.sourceUrl) throw error
      imageUrl = page.sourceUrl
      binary = await sourceAsset(route.sourceSite, imageUrl, headers.referer)
    }
    return { binary, contentType: imageContentType(binary, imageUrl) }
  }
  const { binary, contentType } = thumbnail
    ? await cachedCoverImage(JSON.stringify([route.sourceSite, route.id, imageUrl, headers.referer]), loadImage)
    : await loadImage()
  setHeader(event, 'content-type', contentType)
  setHeader(event, 'cache-control', 'private, max-age=3600')
  return binary
})
