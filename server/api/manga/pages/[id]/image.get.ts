import { baiduSettings } from '~/server/services/baidu-sync'
import { redirectToBaidu, storedCdnUrl } from '~/server/services/baidu-cdn'
import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import prisma from '~/server/lib/prisma'
import { dataRoot } from '~/server/services/storage'
import { readerMedia } from '~/shared/utils/reader-media'
import { readStoredImage } from '~/server/services/archive-files'

export default defineEventHandler(async (event) => {
  const page = await prisma.mangaPage.findUnique({ where: { id: getRouterParam(event, 'id')! }, select: { imagePath: true } })
  if (!page?.imagePath) throw createError({ statusCode: 404, statusMessage: 'Manga page has not been downloaded' })
  if ((await baiduSettings()).cdn) return redirectToBaidu(event, await storedCdnUrl(page.imagePath, true))
  if (page.imagePath.startsWith('archive:') || readerMedia(page.imagePath)?.mediaType === 'video') {
    const image = await readStoredImage(page.imagePath)
    setHeader(event, 'content-type', image.contentType)
    setHeader(event, 'cache-control', 'private, max-age=3600')
    return image.body
  }
  const root = dataRoot(), path = resolve(page.imagePath)
  if (!path.startsWith(root)) throw createError({ statusCode: 400, statusMessage: 'Invalid image path' })
  const extension = extname(path).toLowerCase()
  setHeader(event, 'content-type', extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : extension === '.avif' ? 'image/avif' : extension === '.gif' ? 'image/gif' : 'image/jpeg')
  setHeader(event, 'cache-control', getQuery(event).v ? 'private, max-age=31536000, immutable' : 'private, no-cache')
  return readFile(path)
})
