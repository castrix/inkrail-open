import prisma from '~/server/lib/prisma'
import { isOwner } from '~/server/utils/auth'
import { threadPayload } from '~/server/services/forum-collection'
import { threadPath } from '~/shared/utils/thread-archive'
import { archiveLinkInfo } from '~/shared/utils/archive-links'
import type { ArchiveCollection, ArchiveEntry } from '~/shared/utils/archive-collection'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const owner = isOwner(event)
  const collection = getQuery(event).view === 'collection'
  const limit = 100
  const jobs = await prisma.scrapeJob.findMany({
    where: { type: 'DOWNLOAD_ARCHIVE' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: collection ? limit + 1 : limit, include: { novel: { select: { slug: true, titleOriginal: true } } }
  })
  const history = jobs.map(job => {
    const thread = threadPayload(job.payload)?.forum
    if (!thread) return { ...job, thread: undefined }
    if (!owner) return null
    return { ...job, payload: null, thread: {
      title: thread.title, name: thread.sourceName, number: thread.number || thread.post, kind: thread.kind,
      path: threadPath(thread, thread)
    } }
  }).filter(job => job !== null)
  if (!collection) return history

  // The collection only needs labels and internal destinations. Keep signed
  // download URLs, job payloads and the worker's forum handles off this page.
  const shelf = owner ? await prisma.library.findUnique({ where: { name: 'ZIP Library' }, select: { id: true } }) : null
  const entries = history.slice(0, limit).map((job): ArchiveEntry => {
    const { id, progress, total, status, error, novel, thread } = job
    let payload: { url?: string, offlineOnly?: boolean } | null = null
    try { payload = JSON.parse(job.payload || '{}') } catch { /* Legacy download with no URL. */ }
    const link = archiveLinkInfo(typeof payload?.url === 'string' ? payload.url : '')
    return {
      id, progress, total, status, createdAt: job.createdAt.toISOString(),
      error: error?.replace(/https?:\/\/\S+/gi, '[link]') || null,
      title: novel?.titleOriginal || thread?.title || link.title, slug: novel?.slug || null,
      source: thread?.name || link.source, site: link.site, kind: thread?.kind || link.kind,
      thread: thread ? { path: thread.path, number: thread.number } : null,
      // Once saved, the live file policy is managed in the library and can change.
      offlineOnly: payload?.offlineOnly === true && ['PENDING','RUNNING','PAUSED'].includes(status)
    }
  })
  return { owner, libraryId: shelf?.id || null, truncated: history.length > limit, jobs: entries } satisfies ArchiveCollection
})
