import prisma from '~/server/lib/prisma'
import { readUtf8 } from '~/server/services/storage'

import { markdownParagraphs } from '~/shared/utils/chapter-markdown'
import { baiduSettings } from '~/server/services/baidu-sync'
import { storedCdnUrl } from '~/server/services/baidu-cdn'

import { entityNames } from '~/shared/utils/encyclopedia'

function parseAliases(value: string | null) {
  try {
    const names = JSON.parse(value || '[]')
    return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : []
  } catch { return [] }
}

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const chapter = await prisma.chapter.findUnique({ where: { id }, include: { novel: true, translations: true, encyclopediaScan: true } })
  if (!chapter) throw createError({ statusCode: 404, statusMessage: 'Chapter not found' })
  const statusRecord = chapter.translations.find(item => item.targetLanguage === chapter.novel.targetLanguage)
  const translation = statusRecord && ['APPROVED', 'TRANSLATED', 'NEEDS_REVIEW'].includes(statusRecord.status) && statusRecord.outputPath ? statusRecord : null
  const cdn = (await baiduSettings()).cdn
  const [sourceUrl, translationUrl] = cdn ? await Promise.all([
    chapter.sourcePath ? storedCdnUrl(chapter.sourcePath) : null,
    translation?.outputPath ? storedCdnUrl(translation.outputPath) : null
  ]) : [null, null]
  if (cdn) setHeader(event, 'cache-control', 'private, no-store')
  const [sourceText, translatedText] = cdn ? [null, null] : await Promise.all([
    chapter.sourcePath ? readUtf8(chapter.sourcePath).catch(() => null) : null,
    translation?.outputPath ? readUtf8(translation.outputPath).catch(() => null) : null
  ])
  const priorEntries = { novelId: chapter.novelId, firstPosition: { lt: chapter.position } }
  // CDN text is only available in the browser, so retain the complete dictionary there.
  const readerText = !cdn && getQuery(event).reader === '1'
    ? [sourceText, translatedText].join('\n').replace(/\r/g, '').toLocaleLowerCase() : null
  const names = readerText === null ? null : await prisma.encyclopediaEntry.findMany({
    where: priorEntries, select: { id: true, originalName: true, translatedName: true, aliasesJson: true }
  })
  const matchingIds = names?.filter(entry => entityNames({ ...entry, aliases: parseAliases(entry.aliasesJson) })
    .some(name => readerText!.includes(name.toLocaleLowerCase()))).map(entry => entry.id)
  const [previous, next, translationJob, encyclopediaEntries, chapterMentions] = await Promise.all([
    prisma.chapter.findFirst({ where: { novelId: chapter.novelId, position: { lt: chapter.position } }, orderBy: { position: 'desc' }, select: { id: true, titleOriginal: true, titleTranslated: true } }),
    prisma.chapter.findFirst({ where: { novelId: chapter.novelId, position: { gt: chapter.position } }, orderBy: { position: 'asc' }, select: { id: true, titleOriginal: true, titleTranslated: true } }),
    prisma.scrapeJob.findFirst({ where: { type: 'TRANSLATE_CHAPTER', payload: chapter.id, status: { in: ['PENDING', 'RUNNING', 'CANCEL_REQUESTED'] } }, orderBy: { createdAt: 'desc' }, select: { id: true, status: true, priority: true } }),
    prisma.encyclopediaEntry.findMany({
      where: matchingIds ? { ...priorEntries, id: { in: matchingIds } } : priorEntries,
      include: { mentions: { where: { chapterPosition: { lt: chapter.position } }, orderBy: { chapterPosition: 'asc' } }, visualProfile: { include: { skins: { where: { introducedAtPosition: { lt: chapter.position }, status: 'APPROVED' }, orderBy: { introducedAtPosition: 'desc' } } } } },
      orderBy: [{ type: 'asc' }, { translatedName: 'asc' }, { originalName: 'asc' }]
    }),
    prisma.encyclopediaMention.findMany({ where: { chapterId: chapter.id }, select: { entryId: true } })
  ])
  const contextChapterIds = encyclopediaEntries.flatMap(entry => {
    const firstMention = entry.mentions[0]
    const lastMention = entry.mentions.at(-1)
    return [firstMention?.chapterId || entry.firstChapterId, lastMention?.chapterId].filter((chapterId): chapterId is string => Boolean(chapterId))
  })
  const contextChapters = new Map((await prisma.chapter.findMany({
    where: { id: { in: [...new Set(contextChapterIds)] } },
    select: { id: true, position: true, titleOriginal: true, titleTranslated: true }
  })).map(item => [item.id, item]))
  const mentionedIds = new Set(chapterMentions.map(mention => mention.entryId))
  const entities = encyclopediaEntries.map(entry => {
    const aliases = parseAliases(entry.aliasesJson)
    const firstMention = entry.mentions[0]
    const lastMention = entry.mentions.at(-1)
    return {
      id: entry.id, type: entry.type, originalName: entry.originalName, translatedName: entry.translatedName,
      aliases, description: lastMention?.description || '',
      avatarUrl: entry.visualProfile?.skins[0]?.imagePath ? `/api/character-visuals/skins/${entry.visualProfile.skins[0].id}/image?v=${entry.visualProfile.skins[0].updatedAt.getTime()}` : null,
      fullBodyImageUrl: entry.visualProfile?.skins[0]?.fullBodyPath ? `/api/character-visuals/skins/${entry.visualProfile.skins[0].id}/image?view=full&v=${entry.visualProfile.skins[0].updatedAt.getTime()}` : null,
      firstIntroduction: firstMention ? { description: firstMention.description, chapter: contextChapters.get(firstMention.chapterId) || null } : null,
      lastAppearanceBeforeChapter: lastMention ? { description: lastMention.description, chapter: contextChapters.get(lastMention.chapterId) || null } : null,
      mentionedHere: mentionedIds.has(entry.id)
    }
  })
  return {
    chapter, sourceUrl, translationUrl, source: markdownParagraphs(sourceText), translation: markdownParagraphs(translatedText), entities,
    dictionary: { entryCount: names?.length ?? entities.length, status: chapter.encyclopediaScan?.status || 'NOT_STARTED', error: chapter.encyclopediaScan?.error || null },
    translationStatus: statusRecord?.status || 'NOT_STARTED', translationJob, previous, next
  }
})
