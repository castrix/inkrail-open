import type { ChapterReference } from '../../shared/scraper/types'
import { payloadChapterIds } from '../../shared/utils/job-payload'
import prisma from '../lib/prisma'

type Intent = { sync: true, translate: boolean } | { sync: false, retrySingle: boolean }
const fields = { id:true, sourceChapterId:true, sourceUrl:true, position:true, titleOriginal:true, kind:true, scrapeStatus:true } as const

// SKIPPED belongs to announcements. Only reopen an empty translation after
// the source positively identifies the downloaded chapter as a story.
export const skippedStoryTranslation = {
  status: 'SKIPPED', outputPath: null,
  chapter: { kind: { in: ['MAIN', 'EXTRA'] }, scrapeStatus: 'COMPLETED', sourcePath: { not: null }, sourceHash: { not: null } }
}

// Keep the directory changes and the job reservation in the same SQLite transaction.
// A simultaneous sync and download must not enqueue the same chapter twice.
export function indexNovelChapters(novelId: string, refs: ChapterReference[], intent: Intent) {
  return prisma.$transaction(async tx => {
    const existing = await tx.chapter.findMany({
      where: { novelId, ...(!intent.sync && refs.length < 128 ? { sourceChapterId: { in:refs.map(ref => ref.sourceChapterId) } } : {}) },
      select: fields
    })
    const rows = new Map(existing.map(row => [row.sourceChapterId, row]))
    const missing = refs.filter(ref => !rows.has(ref.sourceChapterId))
    for (const ref of refs) {
      const row = rows.get(ref.sourceChapterId)
      if (row && (row.sourceUrl !== ref.sourceUrl || row.position !== ref.position ||
          row.titleOriginal !== ref.titleOriginal || row.kind !== ref.kind)) {
        const { sourceUrl, position, titleOriginal, kind } = ref
        await tx.chapter.update({ where: { id:row.id }, data: { sourceUrl, position, titleOriginal, kind }, select:{id:true} })
        Object.assign(row, { sourceUrl, position, titleOriginal, kind })
      }
    }
    if (missing.length) {
      const created = await tx.chapter.createManyAndReturn({
        data: missing.map(ref => ({ ...ref, novelId, scrapeStatus:'NOT_DOWNLOADED' })), select: fields
      })
      for (const row of created) rows.set(row.sourceChapterId, row)
    }
    // SQLite does not guarantee the order of rows returned by a bulk insert.
    const ordered = (items: ChapterReference[]) => items.map(ref => rows.get(ref.sourceChapterId)!)
    const chapters = ordered(refs)
    // An older source may have treated a vote request in a chapter title as
    // an announcement. A previous sync may already have corrected the kind
    // without re-downloading the text, leaving its translation skipped.
    const downloaded = chapters.filter(row => row.scrapeStatus === 'COMPLETED').map(row => row.id)
    for (let start = 0; start < downloaded.length; start += 500) {
      await tx.translation.updateMany({
        where: { chapterId: { in: downloaded.slice(start, start + 500) }, ...skippedStoryTranslation },
        data: { status: 'NOT_STARTED', error: null }
      })
    }
    const candidates = intent.sync ? ordered(missing) : chapters.filter(row =>
      row.scrapeStatus !== 'COMPLETED' && (row.scrapeStatus !== 'UNAVAILABLE' || intent.retrySingle))
    const active = candidates.length ? await tx.scrapeJob.findMany({
      where: { novelId, type:'SCRAPE_CHAPTERS', status:{in:['PENDING','RUNNING','WAITING_FOR_ACCESS','RATE_LIMITED','PAUSED','CANCEL_REQUESTED']} },
      select:{payload:true}
    }) : []
    const selections = active.map(row => payloadChapterIds(row.payload))
    const reserved = new Set(selections.flatMap(ids => ids || []))
    const chapterIds = selections.includes(null) ? [] : candidates.filter(row => !reserved.has(row.id)).map(row => row.id)
    if (!chapterIds.length) return { chapters, added:missing.length, chapterIds, job:null }
    await tx.chapter.updateMany({where:{id:{in:chapterIds}}, data:{scrapeStatus:'PENDING',scrapeError:null}})
    const job = await tx.scrapeJob.create({data:{
      novelId, type:'SCRAPE_CHAPTERS', total:chapterIds.length,
      payload: JSON.stringify({chapterIds,...(intent.sync ? {translateAfterDownload:intent.translate} : {})})
    }})
    return { chapters, added:missing.length, chapterIds, job }
  }, { timeout:30_000 })
}
