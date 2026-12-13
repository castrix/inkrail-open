import prisma from '../lib/prisma'
import { workerJobTypes } from '../../shared/utils/download-workers'
import { sourceJobTypes } from '../../shared/utils/job-payload'
import { workerCounts, workerKinds, type WorkerCounts, type WorkerKind } from '../../shared/utils/worker-capacity'

const queues = new Map<string, WorkerKind>()
for (const kind of workerKinds) {
  for (const type of workerJobTypes(kind)!) queues.set(type, kind)
}

type DemandRow = { type: string, status: string, novelId: string | null, jobs: bigint }

// Running downloads own a title across the three download queues. Dictionary
// scans also run in series per novel. Mirror the claim rules in worker.ts.
export function countDemand(rows: DemandRow[], maxima: WorkerCounts) {
  const result = workerCounts()
  const titles = new Set<string>()
  const scans = new Set<string>()
  for (const row of rows) {
    const kind = queues.get(row.type)
    if (!kind || (row.status === 'PENDING' && !maxima[kind])) continue
    const serial = sourceJobTypes.includes(row.type) ? titles : row.type === 'EXTRACT_ENTITIES' ? scans : null
    if (serial && row.novelId) {
      if (serial.has(row.novelId)) continue
      serial.add(row.novelId)
      result[kind]++
    } else {
      result[kind] += Number(row.jobs)
    }
  }
  return result
}

export async function workerDemand(maxima: WorkerCounts) {
  // One indexed queue scan replaces a polling loop in each idle process.
  // Include interrupted runs so a cold worker can recover its expired lease.
  // The warm translator handles prerequisites. Scale out only for chapters
  // whose dictionary is ready, as in nextDictionaryReadyJob.
  const rows = await prisma.$queryRaw<DemandRow[]>`
    SELECT j.type, j.status, j.novelId, COUNT(*) AS jobs
    FROM ScrapeJob j
    WHERE j.status IN ('PENDING','RUNNING','CANCEL_REQUESTED')
      AND (j.status <> 'PENDING' OR j.type NOT IN ('TRANSLATE_CHAPTER','REPAIR_TRANSLATION')
        OR j.novelId IS NULL OR j.payload IS NULL OR EXISTS (
          SELECT 1 FROM Chapter c JOIN EncyclopediaScan s ON s.chapterId = c.id
          WHERE c.id = j.payload AND s.status = 'COMPLETED' AND s.sourceHash = c.sourceHash
        ))
    GROUP BY j.type, j.status, j.novelId
    ORDER BY j.status = 'PENDING', MAX(j.priority) DESC, MIN(j.createdAt), j.type`
  return countDemand(rows, maxima)
}
