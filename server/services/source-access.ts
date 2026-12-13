import prisma from '../lib/prisma'
import { holdChapterStarts } from './download-settings'
import { payloadChapterIds, unfinishedChapterStates, sourceJobTypes } from '../../shared/utils/job-payload'

// Only a worker reporting a real challenge can hold queued downloads. Do not
// affect other sites, unrelated work or a download another worker already owns.
export function holdSourceDownloads(source: string) {
  holdChapterStarts(source)
  return prisma.scrapeJob.updateMany({
    where: { status:'PENDING', type:{ in:sourceJobTypes }, novel:{ is:{ sourceSite:source } } },
    data: { status:'WAITING_FOR_ACCESS', error:'Waiting for source access. Resume after verification.' }
  })
}

export async function waitingBySource() {
  const jobs = await prisma.scrapeJob.findMany({
    where:{ status:'WAITING_FOR_ACCESS', type:{ in:sourceJobTypes } },
    select:{ novel:{ select:{ sourceSite:true } } }
  })
  const counts = new Map<string,number>()
  for (const job of jobs) {
    const id = job.novel?.sourceSite
    if (id) counts.set(id,(counts.get(id) || 0) + 1)
  }
  return counts
}

// A browser-capable source may accept a same-origin hint for the affected chapter.
// Only use a stored chapter from the chosen source, never a client-supplied URL.
export async function verificationTarget(source: string, baseUrl: string) {
  const job = await prisma.scrapeJob.findFirst({
    where:{ type:'SCRAPE_CHAPTERS', status:'WAITING_FOR_ACCESS', novel:{ is:{ sourceSite:source } } },
    orderBy:[{ updatedAt:'desc' },{ startedAt:'desc' }],
    select:{novelId:true, payload:true}
  })
  if (!job?.novelId || !URL.canParse(baseUrl)) return
  const ids = payloadChapterIds(job.payload)
  const chapter = await prisma.chapter.findFirst({
    where:{ novelId:job.novelId, scrapeStatus:{ in:unfinishedChapterStates }, ...(ids ? { id:{ in:ids } } : {}) },
    orderBy:{position:'asc'}, select:{sourceUrl:true}
  })
  if (!chapter || !URL.canParse(chapter.sourceUrl)) return
  const url = new URL(chapter.sourceUrl)
  if (url.protocol !== 'https:' || url.origin !== new URL(baseUrl).origin || url.username || url.password) return
  return url.origin + url.pathname
}
