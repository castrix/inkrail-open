import { createHash } from 'node:crypto'
import type { Prisma, ScrapeJob } from '@prisma/client'
import { createError } from 'h3'
import prisma from '../lib/prisma'
import { mangaJobScope } from './manga-job-scope'
import { finishedJobStates, payloadChapterIds, unfinishedChapterStates, skinScanProfile, skinScanPayload } from '../../shared/utils/job-payload'

type Row = Pick<ScrapeJob, 'id' | 'type' | 'status' | 'attempts' | 'createdAt' | 'updatedAt' | 'startedAt'>
type Target = Row & Pick<ScrapeJob, 'novelId' | 'payload'>
type Tx = Prisma.TransactionClient
const selection = { id:true, type:true, status:true, attempts:true, startedAt:true, createdAt:true, updatedAt:true, novelId:true, payload:true }
const cancelable = ['PENDING', 'RUNNING', 'FAILED', 'PARTIAL', 'PAUSED', 'WAITING_FOR_ACCESS', 'RATE_LIMITED']
const groups = { failed:'FAILED', queued:'PENDING', running:'RUNNING' } as const
const staleMs = 45_000
const stale = (job: Row) => Date.now() - job.updatedAt.getTime() >= staleMs

// Heartbeats and progress change updatedAt, but do not start a new attempt.
// Confirm exactly the jobs shown when the dialog opened, including hidden rows.
function revision(job: Row) {
  return JSON.stringify([job.id, job.type, job.status, job.attempts, job.createdAt,
    job.status === 'RUNNING' ? job.startedAt : job.updatedAt])
}
function token(rows: Row[]) {
  return createHash('sha256').update(rows.map(revision).sort().join('\n')).digest('hex')
}
export function cancelKey(job: Row) {
  return cancelable.includes(job.status) || (job.status === 'CANCEL_REQUESTED' && stale(job)) ? token([job]) : null
}
const activeWindowMs = 30_000
export function activelyWorking(status: string, updatedAt: Date) {
  return ['RUNNING','CANCEL_REQUESTED'].includes(status) && updatedAt.getTime() >= Date.now() - activeWindowMs
}

export function cancelGroups(rows: Row[]) {
  function group(status: string) {
    const matches = rows.filter(job => job.status === status && (status !== 'RUNNING' || activelyWorking(status,job.updatedAt)))
    return {
      count:matches.length, key:token(matches),
      hasScan:matches.some(job => job.type === 'EXTRACT_ENTITIES'),
      external:matches.some(job => ['DOWNLOAD_TORRENT','DOWNLOAD_ARCHIVE'].includes(job.type))
    }
  }
  return { failed:group(groups.failed), queued:group(groups.queued), running:group(groups.running) }
}

function chunks<T>(values: T[], size = 400) {
  const result: T[][] = []
  for (let i = 0; i < values.length; i += size) result.push(values.slice(i, i + size))
  return result
}

// Only release the selected work. Historical failures may overlap newer
// attempts, and a stopped job can contain both saved and unfinished items.
async function releaseDownloads(tx: Tx, rows: Target[]) {
  const byTitle = new Map<string, Target[]>()
  for (const job of rows) {
    if (!job.novelId || !['SCRAPE_CHAPTERS','DOWNLOAD_MANGA'].includes(job.type)) continue
    const key = job.type + ':' + job.novelId
    if (!byTitle.has(key)) byTitle.set(key, [])
    byTitle.get(key)!.push(job)
  }
  for (const jobs of byTitle.values()) {
    const { novelId, type } = jobs[0]!
    const remaining = await tx.scrapeJob.findMany({
      where: { novelId, type, status: { notIn:finishedJobStates } }, select:{payload:true}
    })
    if (type === 'DOWNLOAD_MANGA') {
      const selected = mangaJobScope(jobs)
      if (!selected.pages.size && !selected.chapters.size) continue
      const protectedScope = mangaJobScope(remaining)
      const unfinished = { novelId:novelId!, imagePath:null, downloadStatus:{ in:unfinishedChapterStates } }
      const pages = await tx.mangaPage.findMany({
        where:{ ...unfinished, ...(selected.chapters.size ? {} : { id:{in:[...selected.pages]} }) },
        select:{ id:true, sourcePageId:true }
      })
      const released = pages.filter(page => selected.owns(page) && !protectedScope.owns(page))
      for (const batch of chunks(released)) await tx.mangaPage.updateMany({
        where:{ ...unfinished, id:{ in:batch.map(page => page.id) } },
        data:{ downloadStatus:'NOT_DOWNLOADED', error:null }
      })
      continue
    }
    const reserved = remaining.map(row => payloadChapterIds(row.payload))
    const selected = jobs.map(row => payloadChapterIds(row.payload))
    if (reserved.includes(null)) continue
    const protectedIds = new Set(reserved.flatMap(ids => ids || []))
    const whole = selected.includes(null)
    const ids = whole ? [...protectedIds] : selected.flatMap(ids => ids || []).filter(id => !protectedIds.has(id))
    if (!whole && !ids.length) continue
    const scope = { novelId:novelId!, id:whole ? { notIn:ids } : { in:ids } }
    await tx.chapter.updateMany({
      where: { ...scope, scrapeStatus:{in:unfinishedChapterStates}, sourcePath:null },
      data: { scrapeStatus:'NOT_DOWNLOADED', scrapeError:null }
    })
  }
}

async function releaseRelatedWork(tx: Tx, jobs: Target[]) {
  await releaseDownloads(tx, jobs)
  let paused = 0
  for (const type of ['TRANSLATE_CHAPTER','EXTRACT_ENTITIES','DETECT_CHARACTER_SKINS','GENERATE_CHARACTER_IMAGE']) {
    const profileKey=(payload:string)=>type==='DETECT_CHARACTER_SKINS' ? skinScanProfile(payload) : payload
    const ids = [...new Set(jobs.flatMap(job => job.type === type && job.payload ? [profileKey(job.payload)] : []))]
    for (const batch of chunks(ids)) {
      const payloads=type==='DETECT_CHARACTER_SKINS' ? batch.flatMap(id=>[id,skinScanPayload(id,true)]) : batch
      const remaining = await tx.scrapeJob.findMany({
        where:{ type, payload:{in:payloads}, status:{notIn:finishedJobStates} }, select:{payload:true}
      })
      const reserved = new Set(remaining.map(job => job.payload && profileKey(job.payload)))
      const free = batch.filter(id => !reserved.has(id))
      if (!free.length) continue
      if (type === 'TRANSLATE_CHAPTER') {
        const rows = await tx.translation.findMany({
          where:{chapterId:{in:free}, status:{in:['QUEUED','TRANSLATING','FAILED']}},
          select:{id:true,status:true,outputPath:true,targetLanguage:true,sourceHash:true,
            chapter:{select:{sourceHash:true,novel:{select:{targetLanguage:true}}}}}
        })
        const targets = rows.filter(row => row.status==='QUEUED' || row.status==='TRANSLATING' || row.targetLanguage === row.chapter.novel.targetLanguage)
        const fresh = targets.filter(row => row.outputPath === null).map(row => row.id)
        if (fresh.length) await tx.translation.updateMany({ where:{id:{in:fresh}}, data:{status:'NOT_STARTED',error:null} })
        // A canceled regeneration must leave an earlier translation readable.
        for (const row of targets.filter(row => row.outputPath !== null)) await tx.translation.update({
          where:{id:row.id}, data:{status:row.sourceHash === row.chapter.sourceHash ? 'NEEDS_REVIEW' : 'SOURCE_CHANGED',error:null}
        })
      } else if (type === 'EXTRACT_ENTITIES') {
        const stopped = await tx.encyclopediaScan.updateManyAndReturn({
          where:{chapterId:{in:free},status:{in:['PENDING','RUNNING','FAILED']}},
          data:{status:'CANCELED',error:null}, select:{chapterId:true}
        })
        // Otherwise the scheduler immediately recreates the canceled scan.
        // The owner can resume the dependent work to request a fresh scan.
        if (stopped.length) paused += (await tx.scrapeJob.updateMany({
          where:{type:{in:['TRANSLATE_CHAPTER','REPAIR_TRANSLATION']},payload:{in:stopped.map(s=>s.chapterId)},status:'PENDING'},
          data:{status:'PAUSED',error:'Dictionary scan canceled. Resume to request a new scan.'}
        })).count
      } else if (type === 'DETECT_CHARACTER_SKINS') {
        await tx.characterVisualProfile.updateMany({
          where:{id:{in:free},skinDetectionStatus:{in:['QUEUED','RUNNING','FAILED']}},
          data:{skinDetectionStatus:'NOT_STARTED',skinDetectionError:null}
        })
      } else {
        const skins = await tx.characterSkin.updateManyAndReturn({
          where:{id:{in:free},status:{in:['QUEUED','GENERATING','FAILED']},imagePath:null},
          data:{status:'PROPOSED',error:null},select:{profileId:true}
        })
        const where = { id:{in:skins.map(s=>s.profileId)}, status:{in:['QUEUED','GENERATING','FAILED']} }
        for (const approved of [true, false]) await tx.characterVisualProfile.updateMany({
          where:{...where,skins:{none:{status:{in:['QUEUED','GENERATING']}}, ...(approved ? {some:{status:'APPROVED'}} : {})}},
          data:{status:approved ? 'APPROVED' : 'CANDIDATE',error:null}
        })
      }
    }
  }
  return paused
}

const staleSelection = () => createError({ statusCode:409, statusMessage:'The queue changed. Review the jobs and try again.' })
async function applyCancellation(tx: Tx, jobs: Target[]) {
  const stopping = jobs.filter(job => job.status === 'RUNNING' && !stale(job))
  const stoppingIds = new Set(stopping.map(job => job.id))
  const finished = jobs.filter(job => !stoppingIds.has(job.id))
  const completedAt = new Date()
  for (const rows of chunks(stopping)) {
    const changed = await tx.scrapeJob.updateMany({
      where:{id:{in:rows.map(job=>job.id)},status:'RUNNING'}, data:{status:'CANCEL_REQUESTED'}
    })
    if (changed.count !== rows.length) throw staleSelection()
  }
  for (const rows of chunks(finished)) {
    const changed = await tx.scrapeJob.updateMany({
      where:{id:{in:rows.map(job=>job.id)},status:{notIn:finishedJobStates}},
      data:{status:'CANCELED',completedAt,error:null}
    })
    if (changed.count !== rows.length) throw staleSelection()
  }
  const paused = await releaseRelatedWork(tx, finished)
  return { canceled:finished.length, cancellationRequested:stopping.length, paused }
}

type Request = { key:string } & ({ id:string } | { group:keyof typeof groups })
export async function cancelJobs(types: string[], input: Request) {
  return prisma.$transaction(async tx => {
    const where = 'id' in input ? { id:input.id } : {
      status:groups[input.group],
      ...(input.group === 'running' ? {updatedAt:{gte:new Date(Date.now() - activeWindowMs)}} : {})
    }
    const jobs = await tx.scrapeJob.findMany({ where:{type:{in:types},...where}, select:selection })
    if (!jobs.length || token(jobs) !== input.key || ('id' in input && !cancelKey(jobs[0]!))) throw staleSelection()
    return applyCancellation(tx,jobs)
  }, {timeout:20_000})
}

// Reading controls select chapter IDs. Keep their existing scope distinct from
// Workspace, which can also dismiss historical failures and stop other workers.
export async function cancelReaderJobs(options: { jobIds?: string[], chapterIds?: string[] }) {
  if (!options.jobIds?.length && !options.chapterIds?.length) return { canceled:0, cancellationRequested:0 }
  return prisma.$transaction(async tx => {
    const jobs = await tx.scrapeJob.findMany({
      where:{
        type:{in:['TRANSLATE_CHAPTER','REPAIR_TRANSLATION','RECONCILE_DICTIONARY']},
        status:{in:['PENDING','RUNNING']},
        ...(options.jobIds?.length ? {id:{in:options.jobIds}} : {}),
        ...(options.chapterIds?.length ? {payload:{in:options.chapterIds}} : {})
      },select:selection
    })
    const {canceled,cancellationRequested} = await applyCancellation(tx,jobs)
    return {canceled,cancellationRequested}
  })
}

export async function finishCancellation(id: string) {
  return prisma.$transaction(async tx => {
    const job = await tx.scrapeJob.findUnique({ where:{id}, select:selection })
    if (!job || job.status === 'CANCELED') return true
    if (job.status !== 'CANCEL_REQUESTED') return false
    await applyCancellation(tx,[job])
    return true
  })
}

// Clean up requests left behind by a crash using the same lease as the
// interrupted-job recovery loop. A live worker keeps its heartbeat until done.
export async function recoverCancellations(scope: Prisma.ScrapeJobWhereInput, before: Date) {
  const where = { ...scope, status:'CANCEL_REQUESTED', updatedAt:{lt:before} }
  const rows = await prisma.scrapeJob.findMany({ where, select:{id:true} })
  for (const batch of chunks(rows)) await prisma.$transaction(async tx => {
    const jobs = await tx.scrapeJob.findMany({ where:{...where,id:{in:batch.map(row=>row.id)}}, select:selection })
    await applyCancellation(tx,jobs)
  })
}

export async function beginJob(id: string) {
  // The worker claims the job before importing the handler. A cancel tap
  // during that import must never get overwritten by the handler.
  const [job] = await prisma.scrapeJob.updateManyAndReturn({
    where:{id,status:{in:['PENDING','RUNNING']}},
    data:{status:'RUNNING',startedAt:new Date(),attempts:{increment:1},error:null}
  })
  if (!job) await finishCancellation(id)
  return job
}

export function checkCancellation(id: string) {
  return prisma.scrapeJob.findUniqueOrThrow({where:{id,status:'RUNNING'},select:{id:true}})
}

// Abort blocking operations, including a live agent turn or an archive stream.
// A batched inference can still produce useful results for its other chapters.
export async function withCancellation<T>(job: string | string[], run:(signal:AbortSignal)=>Promise<T>): Promise<T> {
  const ids = typeof job === 'string' ? [job] : job
  const controller = new AbortController()
  let checking = false
  async function check() {
    if (checking || controller.signal.aborted) return
    checking = true
    try {
      const live = await prisma.scrapeJob.findFirst({where:{id:{in:ids},status:'RUNNING'}, select:{id:true}})
      if (!live) controller.abort()
    } finally { checking = false }
  }
  await check()
  controller.signal.throwIfAborted()
  const timer = setInterval(() => { void check().catch(() => {}) }, 600)
  try {
    const result = await run(controller.signal)
    controller.signal.throwIfAborted()
    return result
  } finally { clearInterval(timer) }
}
