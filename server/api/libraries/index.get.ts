import prisma from '~/server/lib/prisma'
import { libraryVisibility } from '~/server/services/library-visibility'
import { ensureDefaultLibrary } from '~/server/services/libraries'
import { recoverReturnedLibraries } from '~/server/services/library-lifecycle'

export default defineEventHandler(async (event) => {
  await recoverReturnedLibraries()
  await ensureDefaultLibrary()
  const { adult } = libraryVisibility(event)
  const shelves = prisma.library.findMany({ orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], include: { _count: { select: { novels: true } } } })
  // Keep the actual count for moves and deletes even on a fully hidden shelf.
  if (adult) return (await shelves).map(library => ({ ...library, visibleCount: library._count.novels }))
  const hiddenCounts = prisma.libraryNovel.groupBy({
    by: ['libraryId'], where: { novel: { contentRating: 'ADULT' } }, _count: { _all: true }
  })
  const [libraries, hidden] = await prisma.$transaction([shelves, hiddenCounts])
  const counts = new Map(hidden.map(row => [row.libraryId, row._count._all]))
  return libraries.map(library => ({
    ...library,
    visibleCount: Math.max(0, library._count.novels - (counts.get(library.id) || 0))
  }))
})
