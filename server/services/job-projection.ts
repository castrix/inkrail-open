import type { JobEstimate, QueueEstimate } from '../../shared/utils/job-eta'
import { workerJobTypes } from '../../shared/utils/download-workers'
import { workerKinds, type WorkerKind, type WorkerCounts } from '../../shared/utils/worker-capacity'
import { sourceJobTypes } from '../../shared/utils/job-payload'

export type EstimateRow = {
  id:string, type:string, novelId:string|null, source:string, total:number, progress:number,
  attempts:number, priority:number, status:string, created:number, started:number, updated:number, chapterId?:string|null
}
export type Runtime = { ms:number|null, basis:JobEstimate['basis'], unitMs?:number }
const category = new Map<string, WorkerKind>()
for (const kind of workerKinds) for (const type of workerJobTypes(kind)!) category.set(type,kind)

// Each active worker owns one slot. A waiting job starts when both the slot
// and any title it shares are free. Unknown durations block only their slot.
export function projectQueue(rows: EstimateRow[], counts: WorkerCounts, runtimes: Map<string,Runtime>,
  paced: Set<string>, now: number) {
  const summary: QueueEstimate = { asOf:now, finishAt:null, timed:0, measuring:0, blocked:0 }
  const estimates = new Map<string,JobEstimate>()
  const slots = new Map<WorkerKind,number[]>()
  const reserved = new Map<string,number>()
  const batch = new Map<string,JobEstimate>()
  for (const kind of workerKinds) slots.set(kind, Array.from({length:counts[kind]}, () => now))
  const active: EstimateRow[] = [], queued: EstimateRow[] = []
  for (const row of rows) {
    if (row.status === 'RUNNING' && now - row.updated < 30_000) active.push(row)
    else if (row.status === 'PENDING') queued.push(row)
    else summary.blocked++
  }
  queued.sort((a,b) => b.priority - a.priority || a.created - b.created || a.id.localeCompare(b.id))

  // Only translations for the chapter being scanned must wait. Workers
  // can still pick up other chapters of the same book.
  const scans = new Map<string, EstimateRow>()
  for (const row of [...active,...queued]) {
    if (row.type === 'EXTRACT_ENTITIES' && row.chapterId) scans.set(row.chapterId,row)
  }
  const ordered: EstimateRow[] = []
  const scheduled = new Set<string>()
  for (const row of queued) {
    const dependency = row.chapterId && ['TRANSLATE_CHAPTER','REPAIR_TRANSLATION'].includes(row.type)
      ? scans.get(row.chapterId) : null
    if (dependency?.status === 'PENDING' && !scheduled.has(dependency.id)) {
      ordered.push(dependency)
      scheduled.add(dependency.id)
    }
    if (!scheduled.has(row.id)) ordered.push(row)
    scheduled.add(row.id)
  }

  function add(id:string, estimate:JobEstimate) {
    estimates.set(id,estimate)
    if (estimate.finishAt !== null) {
      summary.timed++
      summary.finishAt = Math.max(summary.finishAt || 0, estimate.finishAt)
    } else if (estimate.basis === 'paused') summary.blocked++
    else summary.measuring++
  }
  for (const row of [...active, ...ordered]) {
    const running = row.status === 'RUNNING'
    const kind = category.get(row.type)
    const pool = kind && slots.get(kind)
    if (!kind || !pool || (!running && !counts[kind])) {
      add(row.id, {finishAt:null, basis:'paused'})
      continue
    }
    const scan = row.type === 'EXTRACT_ENTITIES'
    const group = scan && running && row.started && row.novelId ? row.novelId + '/' + row.started : ''
    if (group && batch.has(group)) { add(row.id, batch.get(group)!); continue }
    const locks: string[] = []
    if (row.novelId && (scan || sourceJobTypes.includes(row.type))) locks.push((scan ? 'scan/' : 'title/') + row.novelId)
    if (row.type === 'SCRAPE_CHAPTERS' && paced.has(row.source)) locks.push('pace/' + row.source)

    let lane = 0
    for (let i=1; i<pool.length; i++) if (pool[i]! < pool[lane]!) lane = i
    // A worker can be draining after the user lowered a slider.
    if (running && pool[lane] !== now) lane = pool.length
    const dependency = row.chapterId && !scan && scans.get(row.chapterId)
    const ready = dependency ? estimates.get(dependency.id)?.finishAt ?? Infinity : now
    const start = running ? now : Math.max(ready, pool[lane]!, ...locks.map(key => reserved.get(key) || now))
    // If a lock delays this job, prefer the slot currently doing that work.
    // A different idle worker can still handle an unrelated book now.
    if (!running && Number.isFinite(start)) {
      for (let i=0; i<pool.length; i++) {
        if (pool[i]! <= start && pool[i]! > pool[lane]!) lane = i
      }
    }
    const runtime = runtimes.get(row.id)
    const end = runtime?.ms && Number.isFinite(start) ? start + runtime.ms : Infinity
    if (lane < counts[kind] && Number.isFinite(start)) pool[lane] = end
    for (const key of locks) reserved.set(key, Math.max(reserved.get(key) || now, end))
    const estimate: JobEstimate = {
      finishAt: Number.isFinite(end) ? Math.ceil(end) : null,
      basis: Number.isFinite(start) && runtime ? runtime.basis : 'measuring',
      ...(runtime?.unitMs && {unitMs:runtime.unitMs})
    }
    if (group) batch.set(group, estimate)
    add(row.id, estimate)
  }
  return { summary, estimates }
}
