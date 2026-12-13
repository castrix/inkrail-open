import { basename, dirname, relative, resolve } from 'node:path'
import type { Chapter, Novel } from '@prisma/client'
import { createError } from 'h3'
import { chapterDirectory, dataRoot, novelDirectory } from './storage'
import { inside, unsafe, removeManagedDownloads } from './download-files'

export const chapterFileJobs = {
  where: {
    type: { in: ['SCRAPE_CHAPTERS', 'TRANSLATE_CHAPTER', 'REPAIR_TRANSLATION', 'EXTRACT_ENTITIES', 'RECONCILE_DICTIONARY'] },
    status: { in: ['PENDING', 'RUNNING', 'PAUSED', 'WAITING_FOR_ACCESS', 'CANCEL_REQUESTED'] }
  },
  select: { type: true, status: true }
}

type Owner = Pick<Novel, 'slug' | 'sourceSite' | 'sourceNovelId'>
type FileRow = Pick<Chapter, 'position' | 'sourceChapterId' | 'sourcePath'>

// A sync can renumber a chapter. Require the same title, chapter hash and
// original filename even if the stored directory still has its old position.
export function managedChapterPath(novel: Owner, chapter: FileRow) {
  if (!chapter.sourcePath) return null
  const folder = resolve(novelDirectory(novel), 'chapters')
  const file = resolve(chapter.sourcePath)
  const expected = basename(chapterDirectory(novel, chapter)).split('--')[1]
  if (!inside(resolve(dataRoot(), 'library'), folder) || relative(folder, dirname(dirname(file))) ||
    basename(file) !== 'source.md' || !/^\d{6,}--[a-f0-9]{20}$/.test(basename(dirname(file))) ||
    basename(dirname(file)).split('--')[1] !== expected) throw unsafe()
  return file
}

type Scope = { all: true } | { sourceChapterIds: string[] }
const busy = () => createError({ statusCode: 409, statusMessage: 'Chapters are in use. Finish or cancel the download, translation or dictionary job first.' })

export async function deleteNovelDownloads(novelId: string, scope: Scope) {
  return removeManagedDownloads(async (tx, stage) => {
    const novel = await tx.novel.findUnique({ where: { id: novelId }, select: {
      mediaType: true, slug: true, sourceSite: true, sourceNovelId: true, scrapeJobs: { ...chapterFileJobs, take: 1 }
    } })
    if (!novel || novel.mediaType !== 'NOVEL') throw createError({ statusCode: 404, statusMessage: 'Novel not found' })
    if (novel.scrapeJobs.length) throw busy()
    const where = { novelId, scrapeStatus: 'COMPLETED',
      ...('sourceChapterIds' in scope ? { sourceChapterId: { in: scope.sourceChapterIds } } : {})
    }
    const chapters = await tx.chapter.findMany({ where, select: { sourceChapterId: true, position: true, sourcePath: true } })
    if (!chapters.length) return 0
    const paths = new Set<string>()
    for (const row of chapters) {
      const path = managedChapterPath(novel, row)
      if (path) paths.add(path)
    }
    const result = await tx.chapter.updateMany({ where, data: {
      scrapeStatus: 'NOT_DOWNLOADED', sourcePath: null, sourceHash: null, scrapedAt: null, scrapeError: null
    } })
    if (result.count !== chapters.length) throw busy()
    await stage(paths)
    return result.count
  })
}
