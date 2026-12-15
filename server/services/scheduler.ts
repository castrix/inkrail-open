import prisma from '~/server/lib/prisma'
import { syncSourceDirectory, syncMangaChapters } from '~/server/services/scraper'
import { nextZonedRun, syncTranslates } from '~/shared/utils/scheduler'

export async function runDueNovelSchedules(mangaOnly = false) {
  const due = await prisma.novelSyncSchedule.findMany({
    where: { ...(mangaOnly ? { novel: { mediaType: 'MANGA' } } : {}), enabled: true, nextRunAt: { lte: new Date() } },
    include: { novel: { select: { mediaType: true, sourceSite: true, sourceNovelId: true } } },
    orderBy: { nextRunAt: 'asc' }
  })
  for (const schedule of due) {
    const claimed = await prisma.novelSyncSchedule.updateMany({
      // A preference change after the due list was read must win the race.
      where: { id: schedule.id, enabled: true, nextRunAt: schedule.nextRunAt, translateAfterDownload: schedule.translateAfterDownload },
      data: { lastStatus: 'RUNNING', lastRunAt: new Date(), nextRunAt: nextZonedRun(schedule.localTime, schedule.timezone), error: null }
    })
    if (!claimed.count) continue
    try {
      const manga = schedule.novel.mediaType === 'MANGA'
      const translate = syncTranslates(schedule.novel.mediaType, process.env.INKRAIL_ENABLE_TRANSLATION === 'true', schedule.translateAfterDownload)
      const result = manga
        ? await syncMangaChapters(schedule.novel.sourceSite, schedule.novel.sourceNovelId, JSON.parse(schedule.lastResult || '{}').chapterIds || [])
        : await syncSourceDirectory(schedule.novel.sourceSite, schedule.novel.sourceNovelId, { translateNewChapters: translate })
      const summary = { added: result.added, queued: result.queued, total: result.total,
        ...('chapterIds' in result ? { chapterIds: result.chapterIds } : {}), translateAfterDownload: translate && result.queued > 0 }
      await prisma.novelSyncSchedule.update({ where: { id: schedule.id }, data: { lastStatus: 'SUCCESS', lastResult: JSON.stringify(summary), nextRunAt: nextZonedRun(schedule.localTime, schedule.timezone), error: null } })
    } catch (cause) {
      await prisma.novelSyncSchedule.update({ where: { id: schedule.id }, data: { lastStatus: 'FAILED', nextRunAt: nextZonedRun(schedule.localTime, schedule.timezone), error: cause instanceof Error ? cause.message : 'Scheduled sync failed.' } })
    }
  }
  return due.length
}
