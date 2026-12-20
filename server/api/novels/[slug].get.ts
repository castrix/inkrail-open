import prisma from '~/server/lib/prisma'
import { novelReference } from '~/server/services/dictionary/reference'
import { completedPosition } from '~/shared/utils/dictionary'

export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'slug')!
  const novel = await prisma.novel.findUnique({
    where: { slug },
    include: {
      chapters: { orderBy: { position: 'asc' }, include: { translations: true } },
      readingProgress: { include: { chapter: true } },
      glossaryTerms: { orderBy: [{ locked: 'desc' }, { source: 'asc' }] },
      libraryEntries: { include: { library: true } },
      syncSchedule: true
    }
  })
  if (!novel) throw createError({ statusCode: 404, statusMessage: 'Novel not found' })
  const reference=await novelReference(novel,completedPosition(novel.readingProgress))
  return {...novel,...reference}
})
