import { nativeChapterPages } from '../native-chapter-pages'
import { isBridgeSource } from '../../../shared/utils/tachiyomi'
import { deferredJobChapter, deferredPageParts, mangaJobScope, reservedDownloadStates } from '../manga-job-scope'
import type { MangaChapterReference, MangaMetadata, MangaPageReference } from '../../../shared/scraper/types'
import prisma from '../../lib/prisma'
import { invokeSource } from '../extensions'
import { createError } from 'h3'

export { deferredJobChapter }
type StoredPage = { id?: string, sourcePageId: string, downloadStatus: string }

// Page lists are resolved one chapter at a time. Joining on the durable source
// chapter ID avoids guessing page counts or renumbering local files after a sync.
export function withChapterDownloads(chapters: MangaChapterReference[], pages: StoredPage[]) {
  const byChapter = new Map<string, { page: StoredPage; order: number }[]>()
  for (const page of pages) {
    const match = deferredPageParts(page.sourcePageId)
    if (!match) continue
    const group = byChapter.get(match[1]!) || []
    group.push({ page, order: Number(match[2]) })
    byChapter.set(match[1]!, group)
  }
  return chapters.map(chapter => {
    const group = (byChapter.get(chapter.sourceChapterId) || []).sort((a,b) => a.order - b.order).map(item => item.page)
    return {
      ...chapter, sourcePageIds: group.map(page => page.sourcePageId),
      saved: group.filter(page => page.downloadStatus === 'COMPLETED').length
    }
  })
}

export async function queueExtensionChapters(novelId: string, metadata: MangaMetadata, ids?: string[]) {
  const native = metadata.sourceSite && !isBridgeSource(metadata.sourceSite)
  const wanted = ids?.length ? new Set(ids) : null
  const chapters = (metadata.mangaChapters || []).filter(c => !wanted || wanted.has(c.sourceChapterId))
  if (!chapters.length || (wanted && wanted.size !== chapters.length)) throw createError({ statusCode: 404, statusMessage: 'No matching chapters' })
  return prisma.$transaction(async tx => {
    const saved = await tx.mangaPage.findMany({ where: { novelId }, select: { id: true, sourcePageId: true, downloadStatus: true } })
    const jobs = await tx.scrapeJob.findMany({
      where: { novelId, type: 'DOWNLOAD_MANGA', status: { in: reservedDownloadStates } }, select: { payload: true }
    })
    const { chapters: busy, pages } = mangaJobScope(jobs)
    // Existing page-based jobs may still be running during a source upgrade.
    if (pages.size) for (const page of saved) {
      const chapter = deferredPageParts(page.sourcePageId)?.[1]
      if (chapter && pages.has(page.id)) busy.add(chapter)
    }
    const requested = withChapterDownloads(chapters, saved).filter(ch =>
      (!ch.sourcePageIds.length || ch.saved !== ch.sourcePageIds.length) && !busy.has(ch.sourceChapterId))
    if (requested.length) await tx.scrapeJob.createMany({ data: requested.map(ch => ({
      novelId, type: 'DOWNLOAD_MANGA', payload: JSON.stringify({ [native ? 'nativeChapter' : 'tachiyomiChapter']: ch.sourceChapterId }), total: 0
    })) })
    return { queued: requested.length, indexed: chapters.length, chapterJobs: true }
  })
}

export async function prepareExtensionDownload(jobId: string, novel: { id: string, sourceSite: string, sourceNovelId: string }, chapter: string) {
  const bridge = isBridgeSource(novel.sourceSite)
  const refs: MangaPageReference[] = bridge
    ? await invokeSource(novel.sourceSite, 'chapterPages', { id: novel.sourceNovelId, chapter })
    : await nativeChapterPages(novel.sourceSite, novel.sourceNovelId, chapter)
  if (!refs.length) throw new Error('No chapter pages available.')
  return prisma.$transaction(async tx => {
    const local = await tx.mangaPage.findMany({
      where: { novelId: novel.id, sourcePageId: { in: refs.map(p => p.sourcePageId) } },
      select: { id: true, sourcePageId: true, sourceUrl: true, thumbnailUrl: true, downloadStatus: true }
    })
    const known = new Map(local.map(p => [p.sourcePageId, p]))
    if (!bridge) for (const ref of refs) {
      const page = known.get(ref.sourcePageId)
      if (page && page.downloadStatus !== 'COMPLETED' && (page.sourceUrl !== ref.sourceUrl || page.thumbnailUrl !== ref.thumbnailUrl)) {
        await tx.mangaPage.update({ where: { id: page.id }, data: { sourceUrl: ref.sourceUrl, thumbnailUrl: ref.thumbnailUrl } })
      }
    }
    const last = await tx.mangaPage.aggregate({ where: { novelId: novel.id }, _max: { position: true } })
    let position = last._max.position || 0
    const missing = refs.filter(p => !known.has(p.sourcePageId))
    if (missing.length) await tx.mangaPage.createMany({
      data: missing.map(p => ({ ...p, novelId: novel.id, position: ++position }))
    })
    const pages = await tx.mangaPage.findMany({
      where: { novelId: novel.id, sourcePageId: { in: refs.map(p => p.sourcePageId) } }, select: { id: true }
    })
    await tx.scrapeJob.update({ where: { id: jobId, status: 'RUNNING' }, data: { total: refs.length } })
    return pages.map(p => p.id)
  })
}
