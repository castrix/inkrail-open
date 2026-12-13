import prisma from '~/server/lib/prisma'

type SyncResult = {
  added?: number
  queued?: number
  total?: number
  translateAfterDownload?: boolean
  chapterIds?: string[]
}

export default defineEventHandler(async event => {
  const summary = getQuery(event).summary === '1'
  const items = await prisma.novelSyncSchedule.findMany({
    include: { novel: { select: { id: true, slug: true, mediaType: true, titleOriginal: true, titleTranslated: true } } },
    orderBy: [{ enabled: 'desc' }, { nextRunAt: 'asc' }]
  })
  return {
    translation: process.env.INKRAIL_ENABLE_TRANSLATION === 'true',
    items: items.map(({ lastResult, ...item }) => {
      // Chapter IDs are scheduler state and can be much larger than the list itself.
      const result: SyncResult | null = lastResult ? JSON.parse(lastResult) : null
      if (!summary) return { ...item, lastResult, result }
      return { ...item, result: result && {
        added: result.added, queued: result.queued, total: result.total, translateAfterDownload: result.translateAfterDownload
      } }
    })
  }
})
