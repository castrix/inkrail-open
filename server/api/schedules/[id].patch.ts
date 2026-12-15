import { z } from 'zod'
import prisma from '~/server/lib/prisma'
import { nextZonedRun } from '~/shared/utils/scheduler'
import { checkSyncMode, syncFields } from '~/server/services/schedule-settings'

const input = syncFields.partial().extend({ enabled: z.boolean().optional() })
  .refine(value => Object.keys(value).length > 0)

export default defineEventHandler(async (event) => {
  const id = z.string().min(1).parse(getRouterParam(event, 'id'))
  const body = await readValidatedBody(event, input.parse)
  const current = await prisma.novelSyncSchedule.findUnique({
    where: { id }, select: { localTime: true, timezone: true, novel: { select: { mediaType: true } } }
  })
  if (!current) throw createError({ statusCode: 404, statusMessage: 'Schedule not found' })
  checkSyncMode(current.novel.mediaType, body.translateAfterDownload)
  const localTime = body.localTime ?? current.localTime
  const timezone = body.timezone ?? current.timezone
  const reschedule = body.enabled === true || localTime !== current.localTime || timezone !== current.timezone
  return prisma.novelSyncSchedule.update({
    where: { id },
    data: {
      ...body,
      ...(reschedule ? { nextRunAt: nextZonedRun(localTime, timezone) } : {}),
      ...(body.enabled === true ? { error: null } : {})
    }
  })
})
