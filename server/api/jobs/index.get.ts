import { queueEstimates } from '../../services/job-estimates'
import { jobMessage } from '../../services/job-log'
import { characterArtLabels } from '../../services/character-art-jobs'
import { finishedJobStates } from '../../../shared/utils/job-payload'
import { z } from 'zod'
import { activelyWorking as isWorking, cancelKey, cancelGroups } from '~/server/services/job-cancellation'
import prisma from '~/server/lib/prisma'
import { jobCategory, categoryTypes, resumePolicy, resumableStatuses, visibleJobProgress } from '~/server/services/job-queue'

const historyPageSize = 5
const statusPriority = (status: string, updatedAt: Date) => {
  if (isWorking(status, updatedAt)) return 0
  if (status === 'WAITING_FOR_ACCESS' || ['RUNNING', 'CANCEL_REQUESTED'].includes(status)) return 1
  if (status === 'PENDING') return 2
  if (['FAILED', 'PARTIAL', 'RATE_LIMITED', 'PAUSED'].includes(status)) return 3
  return 4
}

export default defineEventHandler(async (event) => {
  const query = z.object({
    category: jobCategory.default('translation'),
    historyNovel: z.string().min(1).max(128).optional(),
    historyPage: z.coerce.number().int().min(1).max(1_000_000).default(1),
    limit: z.coerce.number().int().min(20).max(100_000).default(100)
  }).parse(getQuery(event))
  const type = { in: categoryTypes(query.category) }
  const include = { novel: { select: { titleOriginal: true, titleTranslated:true, slug: true, mediaType: true, sourceSite: true } } } as const
  // Count the full queue for badges and Resume all. History has its own
  // window so a busy queue cannot crowd out the last five outcomes.
  const unfinished = { status: { notIn: finishedJobStates } }
  const past = { type, status: { in: finishedJobStates },
    ...(query.category==='image' && query.historyNovel ? { novelId:query.historyNovel } : {}) }
  const { all, history, groupedCounts, page, pageCount, historyCount } = await prisma.$transaction(async tx => {
    const historyCount = await tx.scrapeJob.count({ where: past })
    const pageCount = Math.max(1, Math.ceil(historyCount / historyPageSize))
    const page = Math.min(query.historyPage, pageCount)
    const all = await tx.scrapeJob.findMany({ where: { type, ...unfinished }, include })
    const history = await tx.scrapeJob.findMany({
      where: past, include,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * historyPageSize, take: historyPageSize
    })
    const groupedCounts = await tx.scrapeJob.groupBy({ by: ['type'], where: unfinished, _count: { _all: true } })
    return { all, history, groupedCounts, page, pageCount, historyCount }
  })
  all.sort((left, right) => {
    const byStatus = statusPriority(left.status, left.updatedAt) - statusPriority(right.status, right.updatedAt)
    if (byStatus) return byStatus
    if (left.status === 'PENDING' && right.status === 'PENDING') {
      return right.priority - left.priority || left.createdAt.getTime() - right.createdAt.getTime()
    }
    return left.createdAt.getTime() - right.createdAt.getTime()
  })
  const [canResume, plan] = await Promise.all([resumePolicy(all), queueEstimates()])
  const resumable = all.filter(canResume).length
  const attention = all.filter(job => resumableStatuses.includes(job.status) ||
    (['RUNNING', 'CANCEL_REQUESTED'].includes(job.status) && !isWorking(job.status, job.updatedAt))).length
  const items = await visibleJobProgress([...all.slice(0, query.limit), ...history])
  const artLabels = await characterArtLabels(items)
  const translationChapterIds = items.filter(job => ['TRANSLATE_CHAPTER', 'REPAIR_TRANSLATION', 'EXTRACT_ENTITIES'].includes(job.type) && job.payload).map(job => job.payload!)
  const chapterTitles = new Map((await prisma.chapter.findMany({
    where: { id: { in: translationChapterIds } },
    select: { id: true, position: true, titleOriginal: true, titleTranslated: true }
  })).map(chapter => [chapter.id, chapter]))
  const countsByType = new Map(groupedCounts.map(item => [item.type, item._count._all]))
  const counts = Object.fromEntries(jobCategory.options.map(category => [
    category, categoryTypes(category).reduce((total,type) => total + (countsByType.get(type) || 0), 0)
  ]))
  const total = all.length + historyCount
  return {
    estimate:plan?.summary, category: query.category, resumable, attention, cancelGroups:cancelGroups(all),
    stopping:all.some(job => job.status === 'CANCEL_REQUESTED' && !cancelKey(job)),
    items: items.map(job => {
      const art = artLabels.get(job.id)
      return { ...job, art, payload:job.type==='GENERATE_CHARACTER_IMAGE' ? art?.skinId ?? null : job.payload,
        estimate:plan?.estimates.get(job.id), error:jobMessage(job.error) || null, cancelKey:cancelKey(job),
        canResume: canResume(job), isWorking: isWorking(job.status, job.updatedAt),
        chapter: job.payload ? chapterTitles.get(job.payload) || null : null }
    }),
    total, counts, queueTotal: all.length, hasMore: all.length > query.limit,
    history: { page, pageSize: historyPageSize, pageCount, total: historyCount }
  }
})
