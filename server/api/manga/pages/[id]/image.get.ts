import { deliveryFor, redirectDownload, storedR2Url } from '~/server/services/cloud-delivery'
import { storedCdnLinks } from '~/server/services/baidu-cdn'
import prisma from '~/server/lib/prisma'
import { readerMedia } from '~/shared/utils/reader-media'
import { readStoredImage } from '~/server/services/archive-files'
import { recoverMissing } from '~/server/services/cloud-fallback'
import { imageContentType } from '~/server/utils/image-format'
import { currentMount } from '~/server/services/cloud-setup-state'
import { cloudArchiveImage, cloudMember } from '~/server/services/cloud-archive'
import { archiveStoredExcluded } from '~/server/services/archive-backup-policy'

export default defineEventHandler(async (event) => {
  const page = await prisma.mangaPage.findUnique({ where: { id: getRouterParam(event, 'id')! }, select: { imagePath: true } })
  if (!page?.imagePath) throw createError({ statusCode: 404, statusMessage: 'Manga page has not been downloaded' })
  const delivery = await deliveryFor(event)
  const { provider } = delivery
  const cdn = delivery.cdn && !archiveStoredExcluded(page.imagePath)
  const query = getQuery(event)
  if (page.imagePath.startsWith('archive:')) {
    if (cdn && query.transfer === '1' && (provider === 'r2' || query.cloudZip === '1' || currentMount()?.mode === 'stream')) {
      setHeader(event, 'cache-control', 'private, no-store')
      return { member: await cloudMember(getRouterParam(event, 'id')!) }
    }
    if (query.transfer !== '1' && currentMount()?.mode === 'stream') {
      const image = await cloudArchiveImage(page.imagePath).catch(() => null)
      if (image) {
        setHeader(event, 'content-type', image.contentType)
        setHeader(event, 'cache-control', 'private, max-age=3600')
        return image.body
      }
    }
  }
  if (cdn && provider === 'r2') {
    const url = await storedR2Url(page.imagePath, { poster: true })
    if (query.transfer === '1') {
      setHeader(event, 'cache-control', 'private, no-store')
      return { file: url ? { provider, url } : null }
    }
    if (url) return redirectDownload(event, url)
  }
  if (query.transfer === '1') {
    setHeader(event, 'cache-control', 'private, no-store')
    if (!cdn) return { file: null }
    const urls = await storedCdnLinks(page.imagePath, true)
    if (!urls.length) return { file: null }
    const size = Number(new URL(urls[0]!).searchParams.get('size'))
    const contentType = readerMedia(page.imagePath)?.contentType || 'image/jpeg'
    return { file: { urls: urls.slice(0, 2), size, contentType } }
  }
  if (cdn && provider === 'baidu') {
    const urls = await storedCdnLinks(page.imagePath, true)
    const alternate = getQuery(event).alternate === '1' && urls[1]
    if (urls.length) return redirectDownload(event, alternate || urls[0]!)
  }
  const stored = page.imagePath
  const image = await readStoredImage(stored).catch(async error => {
    if (stored.startsWith('archive:') || readerMedia(stored)?.mediaType === 'video') throw error
    const body = await recoverMissing(error, stored, 64 * 1024 ** 2)
    return { body, contentType: imageContentType(body, stored) }
  })
  const preview = page.imagePath.startsWith('archive:') || readerMedia(page.imagePath)?.mediaType === 'video'
  setHeader(event, 'content-type', image.contentType)
  setHeader(event, 'cache-control', preview ? 'private, max-age=3600'
    : getQuery(event).v ? 'private, max-age=31536000, immutable' : 'private, no-cache')
  return image.body
})
