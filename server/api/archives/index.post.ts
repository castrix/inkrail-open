import { z } from 'zod'
import { queueArchiveDownload } from '~/server/services/archive-download'
export default defineEventHandler(async event => {
  const body = z.object({ url: z.string().trim().min(1).max(2048), libraryId: z.string().optional() }).parse(await readBody(event))
  try { return await queueArchiveDownload(body.url, body.libraryId) }
  catch (error) { throw createError({ statusCode: 400, statusMessage: error instanceof Error ? error.message : 'Invalid archive URL' }) }
})
