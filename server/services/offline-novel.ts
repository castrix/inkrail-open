import { createError } from 'h3'
import prisma from '~/server/lib/prisma'
import { readUtf8 } from '~/server/services/storage'
import { markdownParagraphs } from '~/shared/utils/chapter-markdown'

export async function offlineIndex(slug: string) {
  const novel = await prisma.novel.findUnique({
    where: { slug },
    select: { slug: true, mediaType: true, titleOriginal: true, titleTranslated: true, targetLanguage: true,
      readingProgress: { select: { chapterId: true } },
      chapters: { orderBy: [{position:'asc'}, {id:'asc'}], select: {
        id: true, titleOriginal: true, sourcePath: true, scrapeStatus: true,
        translations: { where: { status: { in: ['APPROVED', 'TRANSLATED', 'NEEDS_REVIEW'] } },
          select: { outputPath: true, targetLanguage: true } }
      } }
    }
  })
  if (!novel || novel.mediaType !== 'NOVEL') throw createError({statusCode:404, statusMessage:'Novel not found'})
  const ready = novel.chapters.filter(c => c.sourcePath && c.scrapeStatus === 'COMPLETED')
  if (!ready.length || ready.length !== novel.chapters.length) throw createError({statusCode:409,
    statusMessage:'Novel download incomplete', data:{ready:ready.length, total:novel.chapters.length}})
  return { ...novel, chapters: ready, title: novel.titleTranslated || novel.titleOriginal }
}

type OfflineIndex = Awaited<ReturnType<typeof offlineIndex>>

export async function* offlineChapterBatches(book: OfflineIndex) {
  const width = 12
  for (let i = 0; i < book.chapters.length; i += width) {
    yield await Promise.all(book.chapters.slice(i, i + width).map(async chapter => {
      const translated = chapter.translations.find(t => t.targetLanguage === book.targetLanguage)?.outputPath
      const text = translated ? await readUtf8(translated).catch(() => '') : ''
      const content = markdownParagraphs(text || await readUtf8(chapter.sourcePath!))
      if (!content.paragraphs.length) throw createError({ statusCode:409, statusMessage:'Chapter text missing' })
      return { id: chapter.id, title: content.title || chapter.titleOriginal, paragraphs: content.paragraphs }
    }))
  }
}

export async function offlineNovel(slug: string) {
  const book = await offlineIndex(slug)
  const chapters = []
  for await (const batch of offlineChapterBatches(book)) chapters.push(...batch)
  return { slug:book.slug, title:book.title, chapters, chapterId:book.readingProgress?.chapterId }
}
