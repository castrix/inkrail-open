import { completedPosition } from '~/shared/utils/dictionary'
import { chapterFileJobs } from '../../../services/novel-downloads'
import { sourceAttribution } from '../../../services/extensions'
import { metadataStatus } from '~/server/services/novel-metadata'
import prisma from '~/server/lib/prisma'
export default defineEventHandler(async event => {
  const novel = await prisma.novel.findUnique({ where: { slug: getRouterParam(event, 'slug')! }, select: {
    id: true, slug: true, mediaType: true, contentRating: true, titleOriginal: true, titleTranslated: true, author: true, category: true,
    wordCountLabel: true, sourceStatus: true, sourceLanguage: true, sourceSite: true, sourceNovelId: true, description: true, tagsJson: true,
    readingProgress: { select: { position:true, chapterId: true, chapter: { select: { position: true } } } },
    libraryEntries: { select: { library: { select: { id: true, name: true } } } }, syncSchedule: true,
    scrapeJobs: { ...chapterFileJobs, distinct: ['type', 'status'] },
    _count: { select: { chapters: true } }
  } })
  if (!novel || novel.mediaType !== 'NOVEL') throw createError({ statusCode: 404, statusMessage: 'Novel not found' })
  const through = completedPosition(novel.readingProgress)
  const [firstChapter, downloaded, unavailable, counts, metadataTranslation, attribution] = await Promise.all([
    prisma.chapter.findFirst({ where: { novelId: novel.id, scrapeStatus: 'COMPLETED' }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { id: true } }),
    prisma.chapter.count({ where: { novelId: novel.id, scrapeStatus: 'COMPLETED' } }),
    prisma.chapter.count({ where: { novelId: novel.id, scrapeStatus: 'UNAVAILABLE' } }),
    prisma.encyclopediaEntry.groupBy({ by: ['type'], where: { novelId: novel.id, firstPosition: { lte: through } }, _count: true }),
    metadataStatus(novel), sourceAttribution(novel.sourceSite)
  ])
  const { scrapeJobs, ...details } = novel
  const jobs = scrapeJobs.filter(job => job.type === 'SCRAPE_CHAPTERS')
  const busy = jobs.some(job => !['PAUSED', 'WAITING_FOR_ACCESS'].includes(job.status))
  return { ...details, dictionaryThrough:through, downloaded, unavailable, activity: { busy, paused: !busy && jobs.length > 0, locked: scrapeJobs.length > 0 }, ...attribution, metadataTranslation, firstChapter, chapterCount: novel._count.chapters, dictionaryCounts: Object.fromEntries(counts.map(x => [x.type, x._count])) }
})
