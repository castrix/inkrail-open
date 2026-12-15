import { createError } from 'h3'
import { z } from 'zod'
import { validTimezone } from '../../shared/utils/scheduler'

export const syncFields = z.object({
  timezone: z.string().refine(validTimezone, 'Choose a valid IANA timezone'),
  localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  translateAfterDownload: z.boolean().optional()
})

export function checkSyncMode(mediaType: string, translate?: boolean) {
  if (!translate) return
  if (mediaType !== 'NOVEL') throw createError({ statusCode: 400, statusMessage: 'Only novels can be translated.' })
  if (process.env.INKRAIL_ENABLE_TRANSLATION !== 'true') {
    throw createError({ statusCode: 409, statusMessage: 'Translation is off on this host. Choose Download only.' })
  }
}
