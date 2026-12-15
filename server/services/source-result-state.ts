import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'

export type SourceResultLocalStatus = 'Downloaded' | 'Bookmarked'

export async function sourceResultLocalStatuses(sourceSite: string, sourceNovelIds: string[]) {
  const ids = [...new Set(sourceNovelIds.filter(Boolean))]
  const statuses = new Map<string, SourceResultLocalStatus>()
  // Only existence matters for these badges. SQLite otherwise favors the
  // low-selectivity status indexes and walks completed pages across the entire
  // library. Unary + keeps each EXISTS anchored to the indexed novelId.
  for (let offset = 0; offset < ids.length; offset += 400) {
    const keys = Prisma.join(ids.slice(offset, offset + 400))
    const rows = await prisma.$queryRaw<Array<{ sourceNovelId:string, status:SourceResultLocalStatus | null }>>`
      SELECT n.sourceNovelId, CASE
        WHEN EXISTS (SELECT 1 FROM Chapter c WHERE c.novelId = n.id AND +c.scrapeStatus = 'COMPLETED')
          OR EXISTS (SELECT 1 FROM MangaPage m WHERE m.novelId = n.id AND +m.downloadStatus = 'COMPLETED')
          THEN 'Downloaded'
        WHEN EXISTS (SELECT 1 FROM LibraryNovel l WHERE l.novelId = n.id) THEN 'Bookmarked'
      END AS status
      FROM Novel n WHERE n.sourceSite = ${sourceSite} AND n.sourceNovelId IN (${keys})
    `
    for (const row of rows) if (row.status) statuses.set(row.sourceNovelId, row.status)
  }
  return statuses
}

export async function labelSourceResults<T extends { sourceNovelId: string }>(sourceSite: string, results: T[]) {
  const statuses = await sourceResultLocalStatuses(sourceSite, results.map(result => result.sourceNovelId))
  return results.map(result => ({ ...result, localStatus: statuses.get(result.sourceNovelId) || null }))
}
