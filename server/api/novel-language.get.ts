import { z } from 'zod'
import prisma from '../lib/prisma'
import { metadataStatus } from '../services/novel-metadata'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'no-store')
  const sourceNovelId = z.object({
    sourceSite: z.string().regex(/^[a-z][a-z0-9.-]{0,79}$/), sourceNovelId: z.string().min(1).max(500)
  }).parse(getQuery(event))
  const novel = await prisma.novel.findUnique({ where: { sourceSite_sourceNovelId: sourceNovelId } })
  return novel ? metadataStatus(novel) : { status: 'ORIGINAL' }
})
