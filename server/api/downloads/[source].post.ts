import { isBridgeSource } from '../../../shared/utils/tachiyomi'
import { z } from 'zod'
import { queueSourceDownload } from '~/server/services/scraper'
export default defineEventHandler(async event => {
  const body = z.object({ sourceNovelId: z.string().min(1).max(500), allChapters: z.boolean().optional(), sourceChapterIds: z.array(z.string()).min(1).optional(), sourcePageIds: z.array(z.string()).min(1).optional(), libraryId: z.string().optional() }).parse(await readBody(event))
  const source = getRouterParam(event, 'source')!
  if (isBridgeSource(source) && !body.sourceChapterIds?.length && !body.allChapters) {
    throw createError({ statusCode: 400, statusMessage: 'Choose a chapter or confirm downloading all chapters.' })
  }
  return queueSourceDownload(source, body.sourceNovelId, body.sourceChapterIds || body.sourcePageIds, body.libraryId)
})
