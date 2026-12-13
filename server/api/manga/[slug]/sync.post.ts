import prisma from '~/server/lib/prisma'
import { savedMangaDirectory } from '~/server/services/library-manga-chapters'
import { syncMangaChapters } from '~/server/services/scraper'

async function sync(slug: string) {
  const title = await prisma.novel.findUnique({
    where: { slug }, select: { mediaType: true, sourceSite: true, sourceNovelId: true, slug: true }
  })
  if (!title || title.mediaType !== 'MANGA') throw createError({ statusCode: 404, statusMessage: 'Manga not found' })
  const snapshot = await savedMangaDirectory(title)
  if (!snapshot?.mangaChapters.length) {
    throw createError({ statusCode: 409, statusMessage: 'No saved chapter list to sync.' })
  }
  const known = snapshot.mangaChapters.map(chapter => chapter.sourceChapterId)
  const { added, queued, total } = await syncMangaChapters(title.sourceSite, title.sourceNovelId, known, title)
  return { added, queued, total }
}

// Share work between tabs. The snapshot must be read only once per in-flight sync.
const pending = new Map<string, ReturnType<typeof sync>>()
export default defineEventHandler(event => {
  const slug = getRouterParam(event, 'slug')!
  const active = pending.get(slug)
  if (active) return active
  const request = sync(slug).finally(() => pending.delete(slug))
  pending.set(slug, request)
  return request
})
