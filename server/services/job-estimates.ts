import prisma from '../lib/prisma'
import { workerCounts, workerKinds, type WorkerSnapshot } from '../../shared/utils/worker-capacity'
import { chapterIntervalMs, getDownloadSettings } from './download-settings'
import { startWorkers } from './worker-pool'
import { projectQueue, type EstimateRow, type Runtime } from './job-projection'
import { observe, pruneSamples, runtimeFor } from './job-speed'

function median(values:number[]) {
  const sorted = values.filter(x => x>0 && Number.isFinite(x)).sort((a,b) => a-b)
  if (!sorted.length) return
  const middle = Math.floor(sorted.length / 2)
  return (sorted[middle]! + sorted[sorted.length - middle - 1]!) / 2
}

// Only query types represented in the live queue. Ignore multi-attempt jobs:
// startedAt belongs to their last attempt, while progress spans all attempts.
async function typicalTimes(type:string) {
  const rows = await prisma.scrapeJob.findMany({
    where:{ type, status:'COMPLETED', attempts:1, startedAt:{not:null}, completedAt:{not:null}, progress:{gt:0} },
    select:{ startedAt:true, completedAt:true, progress:true, novelId:true, novel:{select:{sourceSite:true}} },
    orderBy:{ completedAt:'desc' }, take:32
  })
  const units = ['SCRAPE_CHAPTERS','DOWNLOAD_MANGA','DOWNLOAD_ARCHIVE'].includes(type)
  const batches = new Map<string,number>()
  const key = (r:typeof rows[number]) => r.novelId + '/' + r.startedAt!.getTime()
  if (type==='EXTRACT_ENTITIES') {
    for (const row of rows) batches.set(key(row), (batches.get(key(row)) || 0) + 1)
  }
  const samples = rows.map(row => ({
    source:row.novel?.sourceSite || '', size:row.progress,
    ms:(row.completedAt!.getTime() - row.startedAt!.getTime()) / (units ? row.progress : batches.get(key(row)) || 1)
  }))
  const typical = (list: typeof samples) => {
    const long = list.filter(s => s.size>1)
    return median((units && long.length ? long : list).map(s => s.ms))
  }
  const all = typical(samples)
  const bySource = new Map([...new Set(samples.map(s => s.source))].map(source =>
    [source, typical(samples.filter(s => s.source===source))]))
  return (source:string) => bySource.get(source) || all
}

async function recentCompletions(row:EstimateRow) {
  if (!row.started || !row.novelId || !row.progress) return []
  const novelId = row.novelId, gte = new Date(row.started)
  if (row.type === 'SCRAPE_CHAPTERS') {
    const items = await prisma.chapter.findMany({
      where:{novelId, scrapeStatus:'COMPLETED', scrapedAt:{gte}}, select:{scrapedAt:true}, orderBy:{scrapedAt:'desc'}, take:31
    })
    return items.map(item => item.scrapedAt!.getTime())
  }
  if (row.type === 'DOWNLOAD_MANGA') {
    const items = await prisma.mangaPage.findMany({
      where:{novelId, downloadStatus:'COMPLETED', downloadedAt:{gte}}, select:{downloadedAt:true}, orderBy:{downloadedAt:'desc'}, take:31
    })
    return items.map(item => item.downloadedAt!.getTime())
  }
  return []
}

export async function measureQueue(snapshot:WorkerSnapshot) {
  const jobs = await prisma.scrapeJob.findMany({
    where:{status:{in:['PENDING','RUNNING','PAUSED','FAILED','PARTIAL','WAITING_FOR_ACCESS','RATE_LIMITED']}},
    select:{ id:true, type:true, novelId:true, payload:true, total:true, progress:true, attempts:true, priority:true, status:true,
      createdAt:true, startedAt:true, updatedAt:true, novel:{select:{sourceSite:true}} }
  })
  const now = Date.now()
  const rows:EstimateRow[] = jobs.map(j => ({ id:j.id, type:j.type, status:j.status, novelId:j.novelId,
    total:j.total, progress:j.progress, priority:j.priority, attempts:j.attempts,
    chapterId:['TRANSLATE_CHAPTER','REPAIR_TRANSLATION','EXTRACT_ENTITIES'].includes(j.type) ? j.payload : null,
    source:j.novel?.sourceSite || '',
    started:j.startedAt?.getTime() || 0, updated:j.updatedAt.getTime(), created:j.createdAt.getTime() }))
  const open = rows.filter(row => row.status==='PENDING' || (row.status==='RUNNING' && now-row.updated < 30_000))
  const running = open.filter(row => row.status==='RUNNING')
  pruneSamples(new Set(running.map(row => row.id)))
  const paced = new Set<string>()
  const intervals=new Map<string,number>()
  const sources = new Set(open.filter(row => row.type==='SCRAPE_CHAPTERS' && row.source).map(row => row.source))
  const history = new Map<string, Awaited<ReturnType<typeof typicalTimes>>>()
  const batchSizes = new Map<string,number>()
  const batchKey = (r:EstimateRow) => r.novelId + '/' + r.started
  for (const row of running) {
    if (row.type==='EXTRACT_ENTITIES') batchSizes.set(batchKey(row), (batchSizes.get(batchKey(row)) || 0)+1)
  }
  const observed = new Map<string, ReturnType<typeof observe>>()
  await Promise.all([
    ...[...sources].map(async source => { const settings=await getDownloadSettings(source).catch(()=>null)
      if (settings?.rateLimit) {
        const delay=settings.delayMs ?? chapterIntervalMs
        if(delay>0) paced.add(source)
        intervals.set(source,delay)
      } }),
    ...[...new Set(open.map(row => row.type))].map(async type => history.set(type,await typicalTimes(type))),
    ...running.map(async row => observed.set(row.id,observe(row,now,await recentCompletions(row))))
  ])
  const speeds = new Map<string, number[]>()
  const speedKey = (row:EstimateRow) => row.type + '/' + row.source
  for (const row of running) {
    const unit = observed.get(row.id)?.unitMs
    if (unit && row.type !== 'DOWNLOAD_TORRENT' && row.type !== 'RECONCILE_DICTIONARY') {
      const key = speedKey(row)
      const samples = speeds.get(key) || []
      samples.push(unit)
      speeds.set(key,samples)
    }
  }
  const rates = new Map([...speeds].map(([key,values]) => [key,median(values)]))
  const estimates = new Map<string,Runtime>()
  for (const row of open) {
    const unit = rates.get(speedKey(row)) || history.get(row.type)?.(row.source)
    const typical = unit && row.type==='EXTRACT_ENTITIES' && row.status==='RUNNING'
      ? unit * (batchSizes.get(batchKey(row)) || 1) : unit
    const min = row.type==='SCRAPE_CHAPTERS' ? intervals.get(row.source) ?? 0 : 0
    estimates.set(row.id,runtimeFor(row, now, typical, min, observed.get(row.id)))
  }
  // Use the pool's actual allocation, including automatic slots shared across
  // source queues. A configured zero means this queue cannot start jobs.
  const counts = workerCounts()
  for (const kind of workerKinds) {
    if (snapshot.managed && snapshot.enabled.includes(kind)) counts[kind] = snapshot.target[kind]
  }
  return projectQueue(rows,counts,estimates,paced,now)
}

// Share concurrent reads without keeping an old estimate after a job has
// been resumed or canceled. No timers run when no one is looking.
let measuring: ReturnType<typeof measureQueue> | undefined
export async function queueEstimates() {
  measuring ||= startWorkers().then(pool => measureQueue(pool.snapshot())).finally(() => { measuring=undefined })
  // A timing sample is optional. Workspace must remain available on error.
  return measuring.catch(() => undefined)
}
