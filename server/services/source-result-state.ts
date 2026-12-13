import prisma from '~/server/lib/prisma'

export type SourceResultLocalStatus = 'Downloaded' | 'Bookmarked'

export async function sourceResultLocalStatuses(sourceSite: string, sourceNovelIds: string[]) {
  const ids = [...new Set(sourceNovelIds.filter(Boolean))]
  if (!ids.length) return new Map<string, SourceResultLocalStatus>()

  const novels = await prisma.novel.findMany({
    where: { sourceSite, sourceNovelId: { in: ids } },
    select: {
      sourceNovelId: true,
      libraryEntries: { select: { id: true }, take: 1 },
      chapters: { where: { scrapeStatus: 'COMPLETED' }, select: { id: true }, take: 1 },
      mangaPages: { where: { downloadStatus: 'COMPLETED' }, select: { id: true }, take: 1 }
    }
  })

  return new Map(novels.flatMap(novel => {
    const downloaded = novel.chapters.length > 0 || novel.mangaPages.length > 0
    const status = downloaded ? 'Downloaded' : novel.libraryEntries.length ? 'Bookmarked' : null
    return status ? [[novel.sourceNovelId, status] as const] : []
  }))
}

export async function labelSourceResults<T extends { sourceNovelId: string }>(sourceSite: string, results: T[]) {
  const statuses = await sourceResultLocalStatuses(sourceSite, results.map(result => result.sourceNovelId))
  return results.map(result => ({ ...result, localStatus: statuses.get(result.sourceNovelId) || null }))
}
