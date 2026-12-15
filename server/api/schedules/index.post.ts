import { libraryMangaDirectory } from '~/server/services/library-manga-chapters'
import { z } from 'zod'
import prisma from '~/server/lib/prisma'
import { nextZonedRun } from '~/shared/utils/scheduler'
import { checkSyncMode, syncFields } from '~/server/services/schedule-settings'

const input = syncFields.extend({
  novelId: z.string().min(1),
  timezone: syncFields.shape.timezone.default('Asia/Jakarta'),
  localTime: syncFields.shape.localTime.default('06:00')
})

export default defineEventHandler(async (event) => {
  const body = await readValidatedBody(event, input.parse)
  const novel = await prisma.novel.findUnique({ where: { id: body.novelId }, select: { mediaType: true, sourceSite: true, sourceNovelId: true, slug: true } })
  if (!novel) throw createError({ statusCode: 404, statusMessage: 'Novel not found' })
  checkSyncMode(novel.mediaType, body.translateAfterDownload)
  const directory = novel.mediaType === 'MANGA' ? await libraryMangaDirectory(novel) : null
  const baseline = directory?.mangaChapters.length ? JSON.stringify({ chapterIds: directory.mangaChapters.map(ch => ch.sourceChapterId) }) : null
  if (novel.mediaType !== 'NOVEL' && !baseline) throw createError({ statusCode: 400, statusMessage: 'This source does not support scheduled sync' })
  const timing = {
    localTime: body.localTime, timezone: body.timezone,
    nextRunAt: nextZonedRun(body.localTime, body.timezone)
  }
  // An older client scheduling the title again must not reset an explicit choice.
  const mode = body.translateAfterDownload === undefined ? {} : { translateAfterDownload: body.translateAfterDownload }
  return prisma.novelSyncSchedule.upsert({
    where: { novelId: body.novelId },
    create: { novelId: body.novelId, lastResult: baseline, ...timing, ...mode },
    update: { enabled: true, ...timing, ...mode, error: null }
  })
})
