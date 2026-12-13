import prisma from '~/server/lib/prisma'

// The home shelf never surfaces private or adult bookmarks, including books
// shared by a public and a private library.
export default defineEventHandler(async () => {
  const latest = await prisma.readingProgress.findFirst({
    where: {
      novel: {
        mediaType: 'NOVEL', contentRating: { not: 'ADULT' },
        libraryEntries: { some: {}, none: { library: { isPrivate: true } } }
      }
    },
    orderBy: { updatedAt: 'desc' },
    select: {
      chapterId: true, chapter: { select: { position: true } },
      novel: { select: { slug: true, titleOriginal: true, titleTranslated: true } }
    }
  })
  return { latest }
})
