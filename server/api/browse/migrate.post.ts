import { z } from 'zod'
import prisma from '../../lib/prisma'
import { sourceManifest } from '../../services/extensions'
import { fetchSourceMetadata } from '../../services/sources'
import { upsertAdultManga, upsertSourceNovel, cacheMangaCover } from '../../services/scraper'
import { queueMetadata } from '../../services/novel-metadata'

export default defineEventHandler(async event => {
  const { novelId, libraryId, sourceSite, sourceNovelId } = z.object({
    novelId: z.string().min(1).max(128),
    libraryId: z.string().min(1).max(128),
    sourceSite: z.string().regex(/^[a-z][a-z0-9.-]{0,79}$/),
    sourceNovelId: z.string().min(1).max(500)
  }).strict().parse(await readBody(event))
  const original = await prisma.libraryNovel.findUnique({
    where: { libraryId_novelId: { libraryId, novelId } },
    select: { novel: { select: { sourceSite: true, mediaType: true } } }
  })
  if (!original) throw createError({ statusCode: 404, statusMessage: 'This bookmark is no longer in the library.' })
  if (original.novel.sourceSite === sourceSite || [original.novel.sourceSite, sourceSite].includes('archive') ||
    (await sourceManifest(sourceSite)).mediaType !== original.novel.mediaType) {
    throw createError({ statusCode: 400, statusMessage: 'Choose another source in the same format.' })
  }
  const metadata = await fetchSourceMetadata(sourceSite, sourceNovelId)
  const manga = original.novel.mediaType === 'MANGA'
  const novel = manga ? await upsertAdultManga(metadata) : await upsertSourceNovel(metadata)
  const entry = { libraryId, novelId: novel.id }
  // Migration is additive, including when this edition is already on another shelf.
  await prisma.libraryNovel.upsert({ where: { libraryId_novelId: entry }, create: entry, update: {} })
  if (!manga) await queueMetadata(novel)
  else if (!novel.coverPath) void cacheMangaCover(novel, metadata).catch(error => console.warn('[manga cover]', error))
  return { slug: novel.slug }
})
