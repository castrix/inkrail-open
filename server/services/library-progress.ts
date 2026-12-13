import { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'

type Count = { novelId: string; total: bigint; completed: bigint }
type Progress = { total: number; completed: number }

function group(rows: Count[]) {
  return new Map(rows.map(row => [row.novelId, { total: Number(row.total), completed: Number(row.completed) }]))
}

// Aggregate just the current shelf page. A relation _count scans both full
// tables and filtering by status first can scan every completed download.
export async function libraryProgress(ids: string[]) {
  if (!ids.length) return { pages: new Map<string, Progress>(), chapters: new Map<string, Progress>() }
  const keys = Prisma.join(ids)
  const [pages, chapters] = await Promise.all([
    prisma.$queryRaw<Count[]>(Prisma.sql`
      SELECT novelId, COUNT(*) AS total, SUM(downloadStatus = 'COMPLETED') AS completed
      FROM MangaPage WHERE novelId IN (${keys}) GROUP BY novelId`),
    prisma.$queryRaw<Count[]>(Prisma.sql`
      SELECT novelId, COUNT(*) AS total, SUM(scrapeStatus = 'COMPLETED') AS completed
      FROM Chapter WHERE novelId IN (${keys}) GROUP BY novelId`)
  ])
  return { pages: group(pages), chapters: group(chapters) }
}
