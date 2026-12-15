import { finishedJobStates, payloadChapterIds, unfinishedChapterStates, sourceJobTypes } from '../../shared/utils/job-payload'
import { z } from 'zod'
import type { Prisma, ScrapeJob } from '@prisma/client'
import prisma from '../lib/prisma'
import { rememberJobIssue } from './job-log'
import { sourceList } from './extensions'
import { workerJobTypes } from '../../shared/utils/download-workers'

export const jobCategory = z.enum(['translation', 'novel', 'manga', 'torrent', 'image'])
export type JobCategory = z.infer<typeof jobCategory>
export function categoryTypes(category: JobCategory) {
  // The Manga tab also contains archive downloads, which have a dedicated worker.
  return category === 'manga' ? [...workerJobTypes('manga')!, ...workerJobTypes('archive')!] : workerJobTypes(category)!
}

export const resumableStatuses = ['WAITING_FOR_ACCESS', 'FAILED', 'PARTIAL', 'PAUSED', 'RATE_LIMITED']
type Job = { type: string, status: string, novel?: { sourceSite: string } | null }
export async function resumePolicy(jobs: Job[]) {
  const usesSource = (job: Job) => sourceJobTypes.includes(job.type) && resumableStatuses.includes(job.status)
  const sources = new Set<string>(jobs.some(usesSource) ? (await sourceList()).map(item => item.id) : [])
  const translation = process.env.INKRAIL_ENABLE_TRANSLATION === 'true'
  return (job: Job) => {
    if (!resumableStatuses.includes(job.status)) return false
    if (job.type === 'DOWNLOAD_ARCHIVE') return true
    if (usesSource(job)) return !!job.novel && sources.has(job.novel.sourceSite)
    return translation && (categoryTypes('translation').includes(job.type) || categoryTypes('image').includes(job.type))
  }
}

type Candidate = Pick<ScrapeJob, 'type' | 'novelId' | 'payload' | 'total'>
type JobProgress = { progress: number, total: number }

async function savedProgress(tx: Prisma.TransactionClient, job: Candidate): Promise<JobProgress> {
  const fresh = { progress:0, total:job.total }
  if (!job.novelId) return fresh
  const ids = payloadChapterIds(job.payload)
  if (job.type === 'SCRAPE_CHAPTERS') {
    const rows = await tx.chapter.groupBy({
      by: ['scrapeStatus'], _count: { _all:true },
      where: { novelId:job.novelId, scrapeStatus:{ in:['COMPLETED', 'UNAVAILABLE', ...unfinishedChapterStates] },
        ...(ids ? { id:{ in:ids } } : {}) }
    })
    return {
      progress: rows.find(row => row.scrapeStatus === 'COMPLETED')?._count._all || 0,
      total: rows.reduce((sum, row) => sum + row._count._all, 0)
    }
  }
  if (job.type === 'DOWNLOAD_MANGA' && ids) {
    const rows = await tx.mangaPage.groupBy({
      by:['downloadStatus'], _count:{ _all:true }, where: { novelId:job.novelId, id:{ in:ids } }
    })
    return {
      progress: rows.find(row => row.downloadStatus === 'COMPLETED')?._count._all || 0,
      total: rows.reduce((sum, row) => sum + row._count._all, 0)
    }
  }
  return fresh
}

// Old whole-book jobs recorded the directory size once. A later resume could
// count chapters added since then, including unsuccessful attempts. Recount
// only inconsistent rows for display, without rewriting historical records.
export async function visibleJobProgress<T extends Candidate & { status:string, progress:number }>(items: T[]) {
  const counts = new Map<string, Promise<JobProgress>>()
  return Promise.all(items.map(async job => {
    if (job.type !== 'SCRAPE_CHAPTERS' || !job.novelId || job.progress <= job.total) return job
    if (finishedJobStates.includes(job.status) || payloadChapterIds(job.payload)) {
      return { ...job, total:job.progress }
    }
    let progress = counts.get(job.novelId)
    if (!progress) {
      progress = savedProgress(prisma, job)
      counts.set(job.novelId,progress)
    }
    return { ...job, ...await progress }
  }))
}

// Resume existing rows in place. A second tap or a concurrent worker cannot
// requeue jobs that have already been claimed, canceled or completed.
export async function resumeJobs(scope: { category: JobCategory } | { id: string } | { waitingSource: string }) {
  const where: Prisma.ScrapeJobWhereInput = 'waitingSource' in scope
    ? { status:'WAITING_FOR_ACCESS', type:{ in:sourceJobTypes }, novel:{ is:{sourceSite:scope.waitingSource} } }
    : { status:{ in:resumableStatuses }, ...('category' in scope ? { type:{ in:categoryTypes(scope.category) } } : {id:scope.id}) }
  const jobs = await prisma.scrapeJob.findMany({
    where,
    select: { id: true, type: true, status: true, payload: true, total: true, novelId: true, updatedAt: true,
      attempts:true, createdAt:true, startedAt:true, progress:true, error:true, novel: { select: { sourceSite: true } } }
  })
  const allowed = await resumePolicy(jobs)
  const eligible = jobs.filter(allowed)
  let resumed = 0
  // Bound write locks on large queues. The snapshot above includes every
  // eligible job in the tab, independent of the current UI page.
  for (let i = 0; i < eligible.length; i += 100) {
    const batch = eligible.slice(i, i + 100)
    const resumedIds = await prisma.$transaction(async tx => {
      const groups = new Map<string, JobProgress & { rows: Prisma.ScrapeJobWhereInput[] }>()
      for (const job of batch) {
        const { progress, total } = await savedProgress(tx, job)
        const key = progress + '/' + total
        const group = groups.get(key) || { progress, total, rows: [] as Prisma.ScrapeJobWhereInput[] }
        group.rows.push({ id: job.id, status: job.status, updatedAt: job.updatedAt })
        groups.set(key, group)
      }
      const ids = new Set<string>()
      for (const { progress, total, rows } of groups.values()) {
        const changed = await tx.scrapeJob.updateManyAndReturn({
          where: { OR: rows }, select:{ id:true }, data: { status: 'PENDING', startedAt: null, completedAt: null, error: null, progress, total }
        })
        for (const row of changed) ids.add(row.id)
      }
      return ids
    })
    // Only archive attempts actually claimed by this resume, outside the DB lock.
    resumed += resumedIds.size
    await Promise.all(batch.filter(job => resumedIds.has(job.id)).map(rememberJobIssue))
  }
  return { resumed, skipped: jobs.length - resumed }
}
