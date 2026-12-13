import { isBridgeSource } from '~/shared/utils/tachiyomi'
import { baiduSettings } from '~/server/services/baidu-sync'
import { libraryCoverCdnUrl, redirectToBaidu, sourceCdnUrl, storedCdnUrl } from '~/server/services/baidu-cdn'
import { sourceAsset } from '~/server/services/extensions'
import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import prisma from '~/server/lib/prisma'
import { dataRoot } from '~/server/services/storage'
import { readerMedia } from '~/shared/utils/reader-media'
import { readStoredImage } from '~/server/services/archive-files'

export default defineEventHandler(async (event) => {
  const novel = await prisma.novel.findUnique({ where: { id: getRouterParam(event, 'slug')! }, select: { coverPath: true, coverUrl: true, sourceSite: true, sourceUrl: true, sourceNovelId: true } })
  if (!novel?.coverPath) {
    if (novel?.coverUrl) {
      const url = novel.coverUrl
      if ((await baiduSettings()).cdn) {
        const link = await sourceCdnUrl(JSON.stringify([novel.sourceSite, novel.sourceNovelId, 'cover']), url, () => sourceAsset(novel.sourceSite, url, novel.sourceUrl))
        return redirectToBaidu(event, link)
      }
      if (isBridgeSource(novel.sourceSite)) {
        return sendRedirect(event, '/api/sources/' + novel.sourceSite + '/cover/' + encodeURIComponent(novel.sourceNovelId), 302)
      }
      return sendRedirect(event, url, 302)
    }
    throw createError({ statusCode: 404, statusMessage: 'Cover unavailable' })
  }
  if ((await baiduSettings()).cdn) {
    if (getQuery(event).size === 'grid') {
      const url = await libraryCoverCdnUrl(novel.coverPath)
      setHeader(event, 'cache-control', 'private, max-age=60')
      setHeader(event, 'referrer-policy', 'no-referrer')
      return sendRedirect(event, url, 307)
    }
    return redirectToBaidu(event, await storedCdnUrl(novel.coverPath, true))
  }
  if (novel.coverPath.startsWith('archive:') || readerMedia(novel.coverPath)?.mediaType === 'video') {
    const image = await readStoredImage(novel.coverPath)
    setHeader(event, 'content-type', image.contentType)
    setHeader(event, 'cache-control', 'private, max-age=3600')
    return image.body
  }
  const root = dataRoot()
  const path = resolve(novel.coverPath)
  if (!path.startsWith(root)) throw createError({ statusCode: 400, statusMessage: 'Invalid cover path' })
  const extension = extname(path).toLowerCase()
  setHeader(event, 'content-type', extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : extension === '.avif' ? 'image/avif' : 'image/jpeg')
  setHeader(event, 'cache-control', 'private, max-age=3600')
  return readFile(path)
})
