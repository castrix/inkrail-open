import prisma from '~/server/lib/prisma'
import { novelReference } from '~/server/services/dictionary/reference'
import { completedPosition } from '~/shared/utils/dictionary'

export default defineEventHandler(async (event) => {
  setHeader(event,'cache-control','private, no-store')
  const slug = getRouterParam(event, 'slug')!
  const novel = await prisma.novel.findUnique({
    where: { slug },
    select: { id: true, mediaType: true, readingProgress: { select: { position:true, chapter: { select: { position: true } } } } }
  })
  if (!novel) throw createError({ statusCode: 404, statusMessage: 'Novel not found' })
  const reference=await novelReference(novel,completedPosition(novel.readingProgress))
  return reference
})
