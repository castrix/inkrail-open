import prisma from '~/server/lib/prisma'
import { serveStoredMedia } from '~/server/services/reader-media'
export default defineEventHandler(async event => {
  const page = await prisma.mangaPage.findUnique({ where: { id: getRouterParam(event, 'id')! }, select: { imagePath: true } })
  if (!page?.imagePath) throw createError({ statusCode: 404, statusMessage: 'Media has not been downloaded' })
  return serveStoredMedia(event, page.imagePath)
})
