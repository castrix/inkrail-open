import type { ScrapeJob } from '@prisma/client'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import prisma from '../lib/prisma'
import { payloadChapterIds } from '../../shared/utils/job-payload'
import { dataRoot, writeAtomic } from './storage'
import { getDownloadSettings } from './download-settings'
import { sourceAttribution } from './extensions'

// Keep the current attempt in ScrapeJob. Save only small, redacted summaries
// when a resume would otherwise discard them. Never expose a worker's console,
// request headers, book content, download URLs or the original job payload.
const maxPrevious = 5
const attempt = z.object({
  number:z.number().int(), status:z.string().max(48), started:z.string().nullable(),
  updated:z.string(), progress:z.number(), total:z.number(), message:z.string().max(600)
})
type Job = Pick<ScrapeJob, 'id'|'createdAt'|'attempts'|'status'|'startedAt'|'updatedAt'|'progress'|'total'|'error'>
function pathFor(job: Job) {
  const name = createHash('sha256').update(job.id + '/' + job.createdAt.toISOString()).digest('hex')
  return join(dataRoot(), 'job-logs', name + '.json')
}

export function jobMessage(value: string | null) {
  if (!value) return ''
  // Limit work before filtering untrusted error text. Do not include stack
  // frames, request bodies, credentials or query strings in the client log.
  return value.slice(0,4096).split(/[\r\n]/,1)[0]!
    .replace(/\b(?:https?|ftp|file):\/\/\S+/gi, '[link]')
    .replace(/\b[A-Za-z]:[\\/].*|(?:^|\s)\/(?:Users|home|root|mnt|var|tmp)\/.*/gi, ' [path]')
    .replace(/\b(?:authorization|cookies?|set-cookie|bearer|api[ _-]?key|access[ _-]?token|token|password|secret|session(?:id)?|signature)\b["']?\s*(?:[:=]\s*|\s+).*/gi, '[redacted]')
    .replace(/[\w+/=-]{48,}/g, '[redacted]')
    .trim().slice(0,600)
}
function summary(job: Job): z.infer<typeof attempt> {
  return {
    number:job.attempts, status:job.status, started:job.startedAt?.toISOString() ?? null,
    updated:job.updatedAt.toISOString(), progress:job.progress, total:job.total, message:jobMessage(job.error)
  }
}
async function previousAttempts(job: Job) {
  try {
    const data = JSON.parse(await readFile(pathFor(job), 'utf8'))
    return attempt.array().max(maxPrevious).parse(data).map(entry => ({
      ...entry, message:jobMessage(entry.message)
    }))
  } catch { return [] }
}
export async function rememberJobIssue(job: Job) {
  try {
    const prior = await previousAttempts(job)
    const saved = [summary(job), ...prior.filter(entry => entry.number !== job.attempts)]
    await writeAtomic(pathFor(job), JSON.stringify(saved.slice(0,maxPrevious)))
  } catch {
    // A logging failure must not block resuming an otherwise recoverable job.
    console.warn('[workspace] Could not retain an earlier job attempt.')
  }
}

async function itemErrors(job: Pick<ScrapeJob, 'type'|'status'|'novelId'|'payload'>) {
  if (!job.novelId || !['FAILED','PARTIAL','UNAVAILABLE','COMPLETED_WITH_SKIPS'].includes(job.status)) return []
  const novelId = job.novelId
  const ids = payloadChapterIds(job.payload)
  const take = 6
  if (job.type === 'SCRAPE_CHAPTERS') {
    const rows = await prisma.chapter.findMany({
      where: { novelId, ...(ids && { id:{ in:ids } }), scrapeStatus:{ in:['FAILED','UNAVAILABLE'] }, scrapeError:{ not:null } },
      orderBy:{ position:'asc' }, select:{ position:true, scrapeError:true }, take
    })
    return rows.map(row => ({ label:'Chapter ' + row.position, message:jobMessage(row.scrapeError) }))
  }
  if (job.type === 'DOWNLOAD_MANGA' && ids) {
    const rows = await prisma.mangaPage.findMany({
      where:{ novelId, id:{ in:ids }, downloadStatus:'FAILED', error:{ not:null } },
      orderBy:{ position:'asc' }, select:{ position:true, error:true }, take
    })
    return rows.map(row => ({ label:'Page ' + row.position, message:jobMessage(row.error) }))
  }
  return []
}

export async function jobLog(id: string) {
  const job = await prisma.scrapeJob.findUnique({
    where:{ id }, select:{ id:true, type:true, status:true, createdAt:true, updatedAt:true, startedAt:true,
      attempts:true, progress:true, total:true, error:true, novelId:true, payload:true, novel:{ select:{ sourceSite:true } } }
  })
  if (!job) return null
  const site = job.novel?.sourceSite
  const download = site && ['SCRAPE_CHAPTERS','DOWNLOAD_MANGA'].includes(job.type)
  const [previous, items, source, settings] = await Promise.all([
    previousAttempts(job), itemErrors(job), site ? sourceAttribution(site) : undefined,
    download ? getDownloadSettings(site).catch(() => undefined) : undefined
  ])
  return {
    created:job.createdAt.toISOString(), current:summary(job), previous, items,
    source:source?.sourceName || site || null, pacing:settings?.rateLimit ?? null
  }
}
