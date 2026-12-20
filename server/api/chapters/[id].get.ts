import prisma from '~/server/lib/prisma'
import { readUtf8 } from '~/server/services/storage'
import { recoverMissing } from '~/server/services/cloud-fallback'
import { markdownParagraphs } from '~/shared/utils/chapter-markdown'
import { deliveryFor, deliveryUrl } from '~/server/services/cloud-delivery'
import { readerDictionary } from '~/server/services/reader-dictionary'
import { targetFor } from '~/server/services/dictionary/language'
import { localizeChapterTitles } from '~/server/services/dictionary/store'

async function readChapter(path: string) {
  try { return await readUtf8(path) }
  catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') return null
    try { return (await recoverMissing(cause, path, 16 * 1024 ** 2)).toString('utf8') }
    catch (error) {
      if (error === cause) return null
      throw error
    }
  }
}

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const chapter = await prisma.chapter.findUnique({ where: { id }, include: { novel: true, translations: true, encyclopediaScan: true } })
  if (!chapter) throw createError({ statusCode: 404, statusMessage: 'Chapter not found' })
  const language=targetFor(chapter.novel.targetLanguage)
  const alternate=language!==chapter.novel.targetLanguage
  const statusRecord = chapter.translations.find(item => item.targetLanguage === language)
  chapter.novel.targetLanguage=language
  const translation = statusRecord && ['APPROVED', 'TRANSLATED', 'NEEDS_REVIEW'].includes(statusRecord.status) && statusRecord.outputPath ? statusRecord : null
  const delivery = await deliveryFor(event)
  const [sourceUrl, translationUrl] = await Promise.all([
    chapter.sourcePath ? deliveryUrl(delivery, chapter.sourcePath) : null,
    translation?.outputPath ? deliveryUrl(delivery, translation.outputPath) : null
  ])
  const cdn = Boolean(sourceUrl || translationUrl)
  // The embedded dictionary can change with reading progress, including rewinds.
  setHeader(event, 'cache-control', 'private, no-store')
  // A matching local copy lets CDN readers get just the dictionary for this
  // chapter. Cloud-only books retain all prior names if the host has no text.
  const reader = getQuery(event).reader === '1'
  const read = (path: string | null | undefined, remote: string | null) =>
    !path ? null : !remote ? readChapter(path) : reader ? readUtf8(path).catch(() => null) : null
  const [sourceText, translatedText] = await Promise.all([
    read(chapter.sourcePath, sourceUrl), read(translation?.outputPath, translationUrl)
  ])
  const hasTexts = (!sourceUrl || sourceText !== null) && (!translationUrl || translatedText !== null)
  const [previous, next, translationJob, { entities, entryCount }] = await Promise.all([
    prisma.chapter.findFirst({ where: { novelId: chapter.novelId, position: { lt: chapter.position } }, orderBy: { position: 'desc' }, select: { id: true, titleOriginal: true, titleTranslated: true } }),
    prisma.chapter.findFirst({ where: { novelId: chapter.novelId, position: { gt: chapter.position } }, orderBy: { position: 'asc' }, select: { id: true, titleOriginal: true, titleTranslated: true } }),
    prisma.scrapeJob.findFirst({ where: { type: 'TRANSLATE_CHAPTER', payload: chapter.id, status: { in: ['PENDING', 'RUNNING', 'CANCEL_REQUESTED'] } }, orderBy: { createdAt: 'desc' }, select: { id: true, status: true, priority: true } }),
    readerDictionary(chapter, reader && hasTexts ? [sourceText, translatedText].join('\n') : null)
  ])
  if (alternate) localizeChapterTitles(language,[chapter,previous,next])
  return {
    chapter, provider: cdn ? delivery.provider : null, sourceUrl, translationUrl, source: markdownParagraphs(sourceUrl ? null : sourceText), translation: markdownParagraphs(translationUrl ? null : translatedText), entities,
    dictionary: { entryCount, status: chapter.encyclopediaScan?.status || 'NOT_STARTED', error: chapter.encyclopediaScan?.error || null },
    translationStatus: statusRecord?.status || 'NOT_STARTED', translationJob, previous, next
  }
})
