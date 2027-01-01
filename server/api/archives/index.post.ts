import { z } from 'zod'
import { queueArchiveDownload } from '~/server/services/archive-download'
import { requireOwner } from '~/server/utils/auth'
export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event, 'cache-control', 'private, no-store')
  if (getHeader(event, 'content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
    throw createError({ statusCode: 415, statusMessage: 'Expected JSON' })
  const body = z.object({ url: z.string().trim().min(1).max(2048), libraryId: z.string().optional(), offlineOnly: z.boolean().optional() }).parse(await readBody(event))
  try { return await queueArchiveDownload(body.url, body.libraryId, body.offlineOnly) }
  catch (error) { throw createError({ statusCode: 400, statusMessage: error instanceof Error ? error.message : 'Invalid archive URL' }) }
})
