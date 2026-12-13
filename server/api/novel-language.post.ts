import { z } from 'zod'
import prisma from '../lib/prisma'
import { queueMetadata } from '../services/novel-metadata'
import { upsertSourceNovel } from '../services/scraper'
import { fetchSourceMetadata } from '../services/sources'
import { requireTranslationEnabled } from '../utils/translation-enabled'

export default defineEventHandler(async event => {
  requireTranslationEnabled()
  const identity = z.object({
    sourceSite: z.string().regex(/^[a-z][a-z0-9.-]{0,79}$/), sourceNovelId: z.string().min(1).max(500)
  }).strict().parse(await readBody(event))
  // The source tab can request a translation without creating a bookmark.
  const novel = await prisma.novel.findUnique({ where: { sourceSite_sourceNovelId: identity } })
    || await upsertSourceNovel(await fetchSourceMetadata(identity.sourceSite, identity.sourceNovelId))
  if (novel.mediaType !== 'NOVEL') throw createError({ statusCode: 400, statusMessage: 'Select a novel to translate' })
  return queueMetadata(novel, true)
})
