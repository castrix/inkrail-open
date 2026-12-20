import { extensionManager } from '../services/extensions'
import { isBridgeSource } from '../../shared/utils/tachiyomi'
import { threadOrigin } from '../../shared/utils/thread-archive'
import { allListingScope, libraryVisibility, listingScope } from '../services/library-visibility'
import { libraryProgress } from '../services/library-progress'
import { recoverReturnedLibraries } from '../services/library-lifecycle'
import { baiduSettings } from '~/server/services/baidu-sync'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import prisma from '~/server/lib/prisma'

const translatedStatuses = ['TRANSLATED', 'NEEDS_REVIEW', 'APPROVED']
const tagsOf = (json: string | null): string[] => { try { const tags = JSON.parse(json || '[]'); return Array.isArray(tags) ? tags.filter(x => typeof x === 'string') : [] } catch { return [] } }

export default defineEventHandler(async (event) => {
  const query = z.object({
    view: z.enum(['library', 'public']).default('library'),
    libraryId: z.string().optional(), q: z.string().max(300).default(''),
    media: z.enum(['all', 'NOVEL', 'MANGA', 'REELS']).default('all'), author: z.string().default(''),
    language: z.string().default(''), tag: z.string().default(''),
    limit: z.coerce.number().int().min(1).max(80).default(40), cursor: z.string().optional(),
    stats: z.enum(['0', '1']).default('1'), summary: z.enum(['0', '1']).default('1')
  }).parse(getQuery(event))
  await recoverReturnedLibraries()
  const visibility = libraryVisibility(event)
  const all = allListingScope(event, visibility)
  const scope = query.libraryId ? listingScope(visibility, { libraryId: query.libraryId })
    : query.view === 'public' ? listingScope(visibility) : all
  const visualMedia = { in: query.media === 'REELS' ? ['REELS'] : query.media === 'MANGA' ? ['MANGA'] : ['MANGA', 'REELS'] }
  const where: Prisma.NovelWhereInput = { AND: [scope,
    ...(query.q.trim() ? [{ OR: [
      ...['titleOriginal', 'titleTranslated', 'author'].map(field => ({ [field]: { contains: query.q.trim() } })),
      { mediaType: 'REELS', tagsJson: { contains: query.q.trim().replace(/^#(?=.)/, '') } }
    ] }] : []),
    ...(query.media !== 'all' ? [{ mediaType: query.media }] : []),
    ...(query.author ? [{ mediaType: visualMedia, author: query.author }] : []),
    ...(query.language ? [{ mediaType: visualMedia, sourceLanguage: query.language }] : []),
    ...(query.tag ? [{ mediaType: visualMedia, tagsJson: { contains: JSON.stringify(query.tag) } }] : [])
  ] }
  let after: Prisma.NovelWhereInput = {}
  if (query.cursor) {
    try {
      const cursor = z.object({ id: z.string(), updatedAt: z.string().datetime() }).parse(JSON.parse(Buffer.from(query.cursor, 'base64url').toString()))
      const date = new Date(cursor.updatedAt)
      after = { OR: [{ updatedAt: { lt: date } }, { updatedAt: date, id: { lt: cursor.id } }] }
    } catch { throw createError({ statusCode: 400, statusMessage: 'Invalid library cursor' }) }
  }
  const rows = await prisma.novel.findMany({
    where: { AND: [where, after] }, take: query.limit + 1, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true, slug: true, titleOriginal: true, titleTranslated: true, author: true, category: true,
      sourceStatus: true, mediaType: true, contentRating: true, sourceLanguage: true, tagsJson: true,
      coverPath: true, coverUrl: true, updatedAt: true, sourceSite: true, sourceNovelId: true,
      libraryEntries: { select: { library: { select: { id: true, name: true, isPrivate: true } } } }
    }
  })
  const hasMore = rows.length > query.limit
  const page = rows.slice(0, query.limit), ids = page.map(row => row.id)
  const [progress, translations, { cdn, provider }, sources] = await Promise.all([
    libraryProgress(ids),
    !ids.length || query.stats === '0' ? [] : prisma.$queryRaw<Array<{ novelId: string, count: bigint }>>(Prisma.sql`SELECT c.novelId, COUNT(*) AS count FROM Translation t JOIN Chapter c ON c.id = t.chapterId WHERE c.novelId IN (${Prisma.join(ids)}) AND t.status IN (${Prisma.join(translatedStatuses)}) GROUP BY c.novelId`),
    baiduSettings(),
    page.some(row => row.mediaType === 'MANGA') ? extensionManager().sources() : []
  ])
  const chapterSources = new Set(sources.filter((s: any) => s.capabilities.includes('chapterPages')).map((s: any) => s.id))
  const translatedMap = new Map(translations.map(x => [x.novelId, Number(x.count)]))
  const items = page.map(({ tagsJson, coverPath, libraryEntries, updatedAt, ...row }) => ({
    ...(row.sourceSite === 'archive' && threadOrigin(row.sourceNovelId) ? { threadSource: row.category?.replace(/ · Thread$/, '') || 'Forum' } : {}),
    ...row, ...(chapterSources.has(row.sourceSite) ? { deferredChapters: true } : {}), tags: tagsOf(tagsJson), chapterCount: (row.mediaType === 'NOVEL' ? progress.chapters : progress.pages).get(row.id)?.total ?? 0,
    scrapedCount: progress.chapters.get(row.id)?.completed ?? 0, downloadedPageCount: progress.pages.get(row.id)?.completed ?? 0,
    translatedCount: query.stats === '0' ? undefined : translatedMap.get(row.id) || 0,
    coverUrl: coverPath || ((cdn || isBridgeSource(row.sourceSite)) && row.coverUrl) ? `/api/novels/${row.id}/cover?v=${updatedAt.getTime()}${cdn ? '&size=grid&delivery=' + provider : ''}` : row.coverUrl,
    libraries: libraryEntries.map(x => x.library)
  }))
  const last = page.at(-1)
  const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({ id: last.id, updatedAt: last.updatedAt.toISOString() })).toString('base64url') : null
  if (query.summary === '0') return { items, hasMore, nextCursor }
  const [total, allCount, chapters, mangaPages, translated, facets] = await Promise.all([
    prisma.novel.count({ where }), prisma.novel.count({ where: all }),
    query.stats === '0' ? 0 : prisma.chapter.count({ where: { novel: { AND: [where, { mediaType: 'NOVEL' }] } } }),
    query.stats === '0' ? 0 : prisma.mangaPage.count({ where: { novel: { AND: [where, { mediaType: visualMedia }] } } }),
    query.stats === '0' ? 0 : prisma.translation.count({ where: { status: { in: translatedStatuses }, chapter: { novel: where } } }),
    prisma.novel.findMany({ where: { AND: [scope, { mediaType: visualMedia }] }, select: { author: true, sourceLanguage: true, tagsJson: true } })
  ])
  return { items, hasMore, nextCursor, total, allCount, ...(query.stats === '0' ? {} : { totalChapters: chapters + mangaPages, translatedChapters: translated }),
    facets: { authors: [...new Set(facets.map(x => x.author).filter(Boolean))].sort(), languages: [...new Set(facets.map(x => x.sourceLanguage))].sort(), tags: [...new Set(facets.flatMap(x => tagsOf(x.tagsJson)))].sort() } }
})
