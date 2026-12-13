import { extensionReference } from '../../../shared/utils/tachiyomi'
import type { MangaChapterReference, MangaMetadata, MangaPageReference } from '../../../shared/scraper/types'
import prisma from '../../lib/prisma'
import { invokeSource } from '../extensions'
import { createError } from 'h3'

const part = /^c(\d+)\.p([1-9]\d*)$/
type StoredPage = { sourcePageId: string, downloadStatus: string }

// Page lists are resolved one chapter at a time. Joining on the durable source
// chapter ID avoids guessing page counts or renumbering local files after a sync.
export function withChapterDownloads(chapters: MangaChapterReference[], pages: StoredPage[]) {
  const byChapter = new Map<string, StoredPage[]>()
  for (const page of pages) {
    const match = page.sourcePageId.match(part)
    if (!match) continue
    const group = byChapter.get(match[1]!) || []
    group[Number(match[2]) - 1] = page
    byChapter.set(match[1]!, group)
  }
  return chapters.map(chapter => {
    const group = byChapter.get(chapter.sourceChapterId)?.filter(Boolean) || []
    return {
      ...chapter, sourcePageIds: group.map(page => page.sourcePageId),
      saved: group.filter(page => page.downloadStatus === 'COMPLETED').length
    }
  })
}
export function deferredJobChapter(payload: string | null) {
  if (!payload?.startsWith('{')) return undefined
  try {
    const id = JSON.parse(payload).tachiyomiChapter
    if (typeof id === 'string' && extensionReference.test(id)) return id
  } catch { /* Older jobs have different payloads. */ }
  return undefined
}

export async function queueExtensionChapters(novelId: string, metadata: MangaMetadata, ids?: string[]) {
  const wanted = ids?.length ? new Set(ids) : null
  const chapters = (metadata.mangaChapters || []).filter(c => !wanted || wanted.has(c.sourceChapterId))
  if (!chapters.length || (wanted && wanted.size !== chapters.length)) throw createError({ statusCode: 404, statusMessage: 'No matching chapters' })
  return prisma.$transaction(async tx => {
    const saved = await tx.mangaPage.findMany({ where: { novelId }, select: { sourcePageId: true, downloadStatus: true } })
    const jobs = await tx.scrapeJob.findMany({
      where: { novelId, type: 'DOWNLOAD_MANGA', status: { in: ['PENDING', 'RUNNING', 'PAUSED'] } }, select: { payload: true }
    })
    const busy = new Set(jobs.map(job => deferredJobChapter(job.payload)))
    const requested = withChapterDownloads(chapters, saved).filter(ch =>
      (!ch.sourcePageIds.length || ch.saved !== ch.sourcePageIds.length) && !busy.has(ch.sourceChapterId))
    if (requested.length) await tx.scrapeJob.createMany({ data: requested.map(ch => ({
      novelId, type: 'DOWNLOAD_MANGA', payload: JSON.stringify({ tachiyomiChapter: ch.sourceChapterId }), total: 0
    })) })
    return { queued: requested.length, indexed: chapters.length, chapterJobs: true }
  })
}

export async function prepareExtensionDownload(jobId: string, novel: { id: string, sourceSite: string, sourceNovelId: string }, chapter: string) {
  const refs: MangaPageReference[] = await invokeSource(novel.sourceSite, 'chapterPages', { id: novel.sourceNovelId, chapter })
  if (!refs.length) throw new Error('No chapter pages available.')
  return prisma.$transaction(async tx => {
    const local = await tx.mangaPage.findMany({
      where: { novelId: novel.id, sourcePageId: { startsWith: 'c' + chapter + '.p' } }, select: { sourcePageId: true }
    })
    const known = new Set(local.map(p => p.sourcePageId))
    const last = await tx.mangaPage.aggregate({ where: { novelId: novel.id }, _max: { position: true } })
    let position = last._max.position || 0
    const missing = refs.filter(p => !known.has(p.sourcePageId))
    if (missing.length) await tx.mangaPage.createMany({
      data: missing.map(p => ({ ...p, novelId: novel.id, position: ++position }))
    })
    const pages = await tx.mangaPage.findMany({
      where: { novelId: novel.id, sourcePageId: { in: refs.map(p => p.sourcePageId) } }, select: { id: true }
    })
    await tx.scrapeJob.update({ where: { id: jobId }, data: { total: refs.length } })
    return pages.map(p => p.id)
  })
}
