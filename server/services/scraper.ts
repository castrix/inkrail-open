import { jobFailure, unavailableChapter } from './job-error'
import { payloadChapterIds, torrentFallbackReason, unfinishedChapterStates } from '../../shared/utils/job-payload'
import { queueMetadata } from './novel-metadata'
import { isBridgeSource } from '../../shared/utils/tachiyomi'
import { queueExtensionChapters, prepareExtensionDownload, deferredJobChapter } from './tachiyomi/chapters'
import { rememberNovelDirectory } from './novel-directory'
import { saveMangaDirectory } from './library-manga-chapters'
import { resolve } from 'node:path'
import prisma from '~/server/lib/prisma'
import { chapterMarkdown, sha256 } from '~/server/utils/content'
import { invokeSource, sourceAsset, sourceManifest } from './extensions'
import { z } from 'zod'
import type { NovelMetadata } from '~/shared/scraper/types'
import { chapterDirectory, mangaCoverPath, mangaPagePath, novelSlug, writeAtomic, writeNovelMetadata } from './storage'

import { putNovelInSourceLibrary } from './libraries'
import { fetchSourceMetadata, parseSourcePages, fetchSourceDirectory, fetchHentaiNexusMetadata, fetchHitomiMetadata, fetchNhentaiMetadata } from './sources'
import { queueNovelTranslations } from './translation'
import type { MangaMetadata } from '~/shared/scraper/types'
import { refreshSourceDownloadPages } from './source-download'
import { paceDownload } from './download-settings'
import { queueTorrentDownload } from './torrent-download'

function titleFields(metadata: NovelMetadata): NovelMetadata {
  const { sourceSite, sourceNovelId, sourceUrl, indexUrl, titleOriginal, author, category,
    wordCountLabel, sourceStatus, description, coverUrl, sourceUpdatedAt } = metadata
  return { sourceSite, sourceNovelId, sourceUrl, indexUrl, titleOriginal, author, category,
    wordCountLabel, sourceStatus, description, coverUrl, sourceUpdatedAt }
}

async function availableSlug(metadata: NovelMetadata) {
  const base = novelSlug(metadata.titleOriginal)
  const taken = await prisma.novel.findUnique({ where: { slug: base }, select: { id: true } })
  // Source IDs may contain paths or be reused by another publisher.
  return taken ? base + '-' + sha256(JSON.stringify([metadata.sourceSite, metadata.sourceNovelId])).slice(0, 12) : base
}

export async function upsertSourceNovel(input: NovelMetadata & { language?: string | null, tags?: string[] }) {
  const manifest = await sourceManifest(input.sourceSite)
  if (manifest.mediaType !== 'NOVEL') throw new Error('Expected a novel source')
  const metadata = { ...titleFields(input), sourceLanguage: input.language || manifest.sourceLanguage, tagsJson: input.tags ? JSON.stringify(input.tags) : undefined }
  const existing = await prisma.novel.findUnique({ where: { sourceSite_sourceNovelId: { sourceSite: metadata.sourceSite, sourceNovelId: metadata.sourceNovelId } } })
  if (existing) return prisma.novel.update({ where: { id: existing.id }, data: metadata })
  return prisma.novel.create({ data: { ...metadata, targetLanguage: process.env.TRANSLATION_TARGET_LANGUAGE || 'English', slug: await availableSlug(metadata) } })
}

export async function upsertAdultManga(metadata: MangaMetadata, saveDirectory = true) {
  const { tags, language } = metadata
  const manifest = await sourceManifest(metadata.sourceSite)
  const data = { ...titleFields(metadata), mediaType: 'MANGA', contentRating: manifest.contentRating, sourceLanguage: language || 'unknown', targetLanguage: 'none', tagsJson: JSON.stringify(tags) }
  const existing = await prisma.novel.findUnique({ where: { sourceSite_sourceNovelId: { sourceSite: metadata.sourceSite, sourceNovelId: metadata.sourceNovelId } } })
  let novel
  if (existing) {
    novel = await prisma.novel.update({ where: { id: existing.id }, data })
  } else {
    novel = await prisma.novel.create({ data: { ...data, slug: await availableSlug(metadata) } })
  }
  if (saveDirectory) await saveMangaDirectory(novel, metadata)
  return novel
}

export async function cacheMangaCover(novel: Awaited<ReturnType<typeof upsertAdultManga>>, metadata: MangaMetadata, force = false) {
  novel = await prisma.novel.update({ where: { id: novel.id }, data: { tagsJson: JSON.stringify(metadata.tags), sourceLanguage: metadata.language || 'unknown' } })
  if (novel.coverPath && !force) return novel
  const firstPage = metadata.pages[0]
  const candidates = [...new Set([firstPage?.sourceUrl, metadata.coverUrl, firstPage?.thumbnailUrl].filter((value): value is string => Boolean(value)))]
  if (!candidates.length) return novel
  const headers = { referer: metadata.sourceUrl, accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' }
  let lastError: unknown
  for (const sourceUrl of candidates) {
    try {
      const binary = await sourceAsset(novel.sourceSite, sourceUrl, headers.referer)
      const coverPath = mangaCoverPath(novel, sourceUrl)
      await writeAtomic(coverPath, binary)
      return prisma.novel.update({ where: { id: novel.id }, data: { coverPath } })
    } catch (error) { lastError = error }
  }
  console.warn(`[manga cover] ${metadata.sourceSite}/${metadata.sourceNovelId}: ${lastError instanceof Error ? lastError.message : 'Could not cache cover'}`)
  return novel
}

function needsHentaiNexusCoverRepair(novel: Awaited<ReturnType<typeof upsertAdultManga>>, metadata: MangaMetadata) {
  return false
}

async function bookmarkAdultManga(metadata: MangaMetadata, libraryId?: string) {
  const novel = await upsertAdultManga(metadata)
  const library = await putNovelInSourceLibrary(novel.id, metadata.sourceSite, libraryId)
  if (!novel.coverPath || needsHentaiNexusCoverRepair(novel, metadata)) void cacheMangaCover(novel, metadata, needsHentaiNexusCoverRepair(novel, metadata))
    .catch(error => console.warn(`[manga cover] background cache failed: ${error instanceof Error ? error.message : String(error)}`))
  return { novel, library }
}

export async function bookmarkHentaiNexusGallery(sourceNovelId: string, libraryId?: string) {
  const metadata = await fetchHentaiNexusMetadata(sourceNovelId)
  return bookmarkAdultManga(metadata, libraryId)
}

export async function bookmarkNhentaiGallery(sourceNovelId: string, libraryId?: string) {
  const metadata = await fetchNhentaiMetadata(sourceNovelId)
  return bookmarkAdultManga(metadata, libraryId)
}

export async function bookmarkHitomiGallery(sourceNovelId: string, libraryId?: string) {
  const metadata = await fetchHitomiMetadata(sourceNovelId)
  return bookmarkAdultManga(metadata, libraryId)
}

export async function syncSourceDirectory(source: string, sourceNovelId: string, options: { translateNewChapters?: boolean } = {}) {
  const metadata = await fetchSourceMetadata(source, sourceNovelId)
  const novel = await upsertSourceNovel(metadata)
  const { parsed, transport } = await fetchSourceDirectory(source, sourceNovelId)
  rememberNovelDirectory(novel.id, parsed.chapters)
  const existing = new Set((await prisma.chapter.findMany({
    where: { novelId: novel.id },
    select: { sourceChapterId: true }
  })).map(chapter => chapter.sourceChapterId))

  const chapters = await prisma.$transaction(parsed.chapters.map(chapter => prisma.chapter.upsert({
    where: { novelId_sourceChapterId: { novelId: novel.id, sourceChapterId: chapter.sourceChapterId } },
    create: { novelId: novel.id, ...chapter, scrapeStatus: 'NOT_DOWNLOADED' },
    update: { sourceUrl: chapter.sourceUrl, position: chapter.position, titleOriginal: chapter.titleOriginal, kind: chapter.kind }
  })))
  const addedSourceIds = new Set(parsed.chapters.filter(chapter => !existing.has(chapter.sourceChapterId)).map(chapter => chapter.sourceChapterId))
  const addedChapters = chapters.filter(chapter => addedSourceIds.has(chapter.sourceChapterId) && chapter.scrapeStatus !== 'COMPLETED')
  const activeJobs = await prisma.scrapeJob.findMany({
    where: { novelId: novel.id, type: 'SCRAPE_CHAPTERS', status: { in: ['PENDING', 'RUNNING', 'WAITING_FOR_ACCESS'] } },
    select: { payload: true }
  })
  const legacyBulkActive = activeJobs.some(job => payloadChapterIds(job.payload) === null)
  const activeIds = new Set(activeJobs.flatMap(job => payloadChapterIds(job.payload) || []))
  const queued = legacyBulkActive ? [] : addedChapters.filter(chapter => !activeIds.has(chapter.id))
  const job = queued.length ? await prisma.$transaction(async transaction => {
    const chapterIds = queued.map(chapter => chapter.id)
    await transaction.chapter.updateMany({ where: { id: { in: chapterIds } }, data: { scrapeStatus: 'PENDING', scrapeError: null } })
    return transaction.scrapeJob.create({ data: {
      novelId: novel.id, type: 'SCRAPE_CHAPTERS', total: queued.length,
      payload: JSON.stringify({ chapterIds, translateAfterDownload: options.translateNewChapters === true })
    } })
  }) : null
  await writeNovelMetadata(novel, parsed.chapters.length)
  return {
    novelId: novel.id,
    total: parsed.chapters.length,
    added: addedSourceIds.size,
    queued: queued.length,
    job,
    transport,
    syncedAt: new Date()
  }
}

function shouldTranslateAfterDownload(payload: string | null) {
  if (!payload) return false
  try {
    return JSON.parse(payload).translateAfterDownload === true
  } catch { return false }
}

export async function queueNovelDownload(source: string, sourceNovelId: string, sourceChapterIds?: string[], libraryId?: string) {
  const metadata = await fetchSourceMetadata(source, sourceNovelId)
  const novel = await upsertSourceNovel(metadata)
  if (!(await prisma.libraryNovel.findFirst({ where: { novelId: novel.id } }))) {
    await putNovelInSourceLibrary(novel.id, source, libraryId)
    await queueMetadata(novel)
  }
  const { parsed, transport } = await fetchSourceDirectory(source, sourceNovelId)
  rememberNovelDirectory(novel.id, parsed.chapters)
  const requested = sourceChapterIds?.length ? new Set(sourceChapterIds) : null
  const references = parsed.chapters.filter(chapter => !requested || requested.has(chapter.sourceChapterId))
  if (requested && references.length !== requested.size) throw createError({ statusCode: 404, statusMessage: 'One or more chapters were not found at the source' })

  const chapters = await prisma.$transaction(references.map(chapter => prisma.chapter.upsert({
    where: { novelId_sourceChapterId: { novelId: novel.id, sourceChapterId: chapter.sourceChapterId } },
    create: { novelId: novel.id, ...chapter },
    update: { sourceUrl: chapter.sourceUrl, position: chapter.position, titleOriginal: chapter.titleOriginal, kind: chapter.kind }
  })))
  // Skip known unavailable entries in bulk. Selecting an individual chapter
  // explicitly lets the reader check it again if the publisher restores it.
  const candidates = chapters.filter(chapter => chapter.scrapeStatus !== 'COMPLETED' &&
    (chapter.scrapeStatus !== 'UNAVAILABLE' || requested?.size === 1))
  const activeJobs = await prisma.scrapeJob.findMany({ where: { novelId: novel.id, type: 'SCRAPE_CHAPTERS', status: { in: ['PENDING', 'RUNNING', 'WAITING_FOR_ACCESS'] } }, select: { payload: true } })
  const legacyBulkActive = activeJobs.some(job => payloadChapterIds(job.payload) === null)
  const activeIds = new Set(activeJobs.flatMap(job => payloadChapterIds(job.payload) || []))
  const queued = legacyBulkActive ? [] : candidates.filter(chapter => !activeIds.has(chapter.id))
  const job = queued.length ? await prisma.$transaction(async transaction => {
    const chapterIds = queued.map(chapter => chapter.id)
    await transaction.chapter.updateMany({ where: { id: { in: chapterIds } }, data: { scrapeStatus: 'PENDING', scrapeError: null } })
    return transaction.scrapeJob.create({ data: {
      novelId: novel.id,
      type: 'SCRAPE_CHAPTERS',
      total: queued.length,
      payload: JSON.stringify({ chapterIds })
    } })
  }) : null
  const queuedIds = new Set(queued.map(chapter => chapter.id))
  await writeNovelMetadata(novel, await prisma.chapter.count({ where: { novelId: novel.id } }))
  return {
    novel, job, queued: queued.length, indexed: chapters.length, directoryCount: parsed.chapters.length, transport,
    chapters: chapters.map(chapter => ({ id: chapter.id, sourceChapterId: chapter.sourceChapterId, scrapeStatus: queuedIds.has(chapter.id) ? 'PENDING' : chapter.scrapeStatus }))
  }
}

export async function queueHentaiNexusDownload(sourceNovelId: string, sourcePageIds?: string[], libraryId?: string) {
  const metadata = await fetchHentaiNexusMetadata(sourceNovelId)
  return queueAdultMangaDownload(metadata, sourcePageIds, libraryId)
}

export async function queueNhentaiDownload(sourceNovelId: string, sourcePageIds?: string[], libraryId?: string) {
  const metadata = await fetchNhentaiMetadata(sourceNovelId)
  return queueAdultMangaDownload(metadata, sourcePageIds, libraryId)
}

export async function queueHitomiDownload(sourceNovelId: string, sourcePageIds?: string[], libraryId?: string) {
  const metadata = await fetchHitomiMetadata(sourceNovelId)
  return queueAdultMangaDownload(metadata, sourcePageIds, libraryId)
}

async function indexMangaPages(novelId: string, references: MangaMetadata['pages']) {
  const existingPages = new Map((await prisma.mangaPage.findMany({
    where: { novelId, sourcePageId: { in: references.map(page => page.sourcePageId) } },
    select: { id: true, sourcePageId: true, sourceUrl: true, thumbnailUrl: true, position: true, downloadStatus: true }
  })).map(page => [page.sourcePageId, page]))
  const repairedIds = new Set(references.filter(page => {
    const existing = existingPages.get(page.sourcePageId)
    return existing && existing.downloadStatus !== 'COMPLETED' && existing.sourceUrl !== page.sourceUrl
  }).map(page => page.sourcePageId))
  const missingPages = references.filter(page => !existingPages.has(page.sourcePageId))
  const changedPages = references.filter(page => {
    const existing = existingPages.get(page.sourcePageId)
    return existing && (existing.sourceUrl !== page.sourceUrl || existing.thumbnailUrl !== page.thumbnailUrl || existing.position !== page.position)
  })
  const pages = await prisma.$transaction(async transaction => {
    if (missingPages.length) await transaction.mangaPage.createMany({ data: missingPages.map(page => ({ novelId, ...page })) })
    for (const page of changedPages) await transaction.mangaPage.update({
      where: { id: existingPages.get(page.sourcePageId)!.id },
      data: {
        sourceUrl: page.sourceUrl, thumbnailUrl: page.thumbnailUrl, position: page.position,
        ...(repairedIds.has(page.sourcePageId) ? { downloadStatus: 'PENDING', error: null } : {})
      }
    })
    return transaction.mangaPage.findMany({
      where: { novelId, sourcePageId: { in: references.map(page => page.sourcePageId) } },
      orderBy: { position: 'asc' }
    })
  })
  return { pages, repairedIds }
}

async function prepareGalleryImages(jobId: string, novel: Awaited<ReturnType<typeof upsertAdultManga>>, reason: string) {
  const references = parseSourcePages(await invokeSource(novel.sourceSite, 'torrentFallback', {
    id: novel.sourceNovelId, reason, wordCountLabel: novel.wordCountLabel
  }))
  if (!references.length) throw new Error('Source returned no gallery pages')
  const { pages } = await indexMangaPages(novel.id, references)
  const chapterIds = pages.map(page => page.id)
  // Persist before requesting images. Resume can reuse the selection and
  // skip completed files without another gallery or torrent lookup.
  await prisma.scrapeJob.update({ where: { id: jobId }, data: {
    payload: JSON.stringify({ chapterIds, torrentFallback: reason }), total: pages.length,
    progress: pages.filter(page => page.downloadStatus === 'COMPLETED').length
  } })
  return chapterIds
}

async function queueAdultMangaDownload(metadata: MangaMetadata, sourcePageIds?: string[], libraryId?: string, saveDirectory = true) {
  const novel = await upsertAdultManga(metadata, saveDirectory)
  const existingEntry = await prisma.libraryNovel.findFirst({ where: { novelId: novel.id } })
  const library = libraryId
    ? await putNovelInSourceLibrary(novel.id, metadata.sourceSite, libraryId)
    : existingEntry ? null : await putNovelInSourceLibrary(novel.id, metadata.sourceSite)
  if (!novel.coverPath || needsHentaiNexusCoverRepair(novel, metadata)) void cacheMangaCover(novel, metadata, needsHentaiNexusCoverRepair(novel, metadata))
    .catch(error => console.warn(`[manga cover] background cache failed: ${error instanceof Error ? error.message : String(error)}`))
  if (metadata.deferredChapters) {
    const result = await queueExtensionChapters(novel.id, metadata, sourcePageIds)
    return { novel, library, ...result, repaired: 0, job: null, pageCount: 0 }
  }
  const requested = sourcePageIds?.length ? new Set(sourcePageIds) : null
  const references = metadata.pages.filter(page => !requested || requested.has(page.sourcePageId))
  if (requested && references.length !== requested.size) throw createError({ statusCode: 404, statusMessage: 'One or more manga pages were not found' })
  const { pages, repairedIds } = await indexMangaPages(novel.id, references)
  const candidates = pages.filter(page => page.downloadStatus !== 'COMPLETED')
  const job = candidates.length ? await prisma.$transaction(async transaction => {
    // A daily check and a manual sync may reach this point at the same time.
    const activeJobs = await transaction.scrapeJob.findMany({ where: { novelId: novel.id, type: 'DOWNLOAD_MANGA', status: { in: ['PENDING', 'RUNNING', 'PAUSED'] } }, select: { payload: true } })
    const activeIds = new Set(activeJobs.flatMap(job => payloadChapterIds(job.payload) || []))
    const pageIds = candidates.filter(page => !activeIds.has(page.id)).map(page => page.id)
    if (!pageIds.length) return null
    await transaction.mangaPage.updateMany({
      where: { id: { in: pageIds } },
      data: { downloadStatus: 'PENDING', error: null }
    })
    return transaction.scrapeJob.create({ data: {
      novelId: novel.id, type: 'DOWNLOAD_MANGA', total: pageIds.length,
      payload: JSON.stringify({ chapterIds: pageIds })
    } })
  }) : null
  return { novel, library, job, queued: job?.total || 0, repaired: repairedIds.size, indexed: pages.length, pageCount: metadata.pages.length }
}

export async function syncMangaChapters(source: string, id: string, knownIds: string[], saved?: { slug: string, sourceSite: string, sourceNovelId: string }) {
  // A sync must check the upstream directory even if Browse just populated the cache.
  const metadata = await fetchSourceMetadata(source, id, { forceRefresh: true })
  const chapters = metadata.mangaChapters
  if (!chapters?.length) throw new Error('Chapter directory unavailable')
  const known = new Set(knownIds)
  const added = chapters.filter(chapter => !known.has(chapter.sourceChapterId))
  const ids = metadata.deferredChapters ? added.map(chapter => chapter.sourceChapterId) : added.flatMap(chapter => chapter.sourcePageIds)
  // Keep the old snapshot on failure so retrying can still find these chapters.
  const result = ids.length ? await queueAdultMangaDownload(metadata, ids, undefined, !saved) : null
  if (saved) await saveMangaDirectory(saved, metadata)
  return { added: added.length, queued: result?.queued || 0, total: chapters.length,
    chapterIds: [...new Set([...knownIds, ...chapters.map(ch => ch.sourceChapterId)])] }
}

async function queueTorrentMangaDownload(metadata: MangaMetadata, sourcePageIds?: string[], libraryId?: string) {
  if (sourcePageIds?.length) throw createError({ statusCode: 400, statusMessage: 'This source downloads complete galleries' })
  const novel = await upsertAdultManga(metadata)
  const existingEntry = await prisma.libraryNovel.findFirst({ where: { novelId: novel.id } })
  const library = libraryId
    ? await putNovelInSourceLibrary(novel.id, metadata.sourceSite, libraryId)
    : existingEntry ? null : await putNovelInSourceLibrary(novel.id, metadata.sourceSite)
  if (!novel.coverPath) void cacheMangaCover(novel, metadata)
    .catch(error => console.warn(`[manga cover] background cache failed: ${error instanceof Error ? error.message : String(error)}`))
  const job = await queueTorrentDownload(novel.id, metadata.sourceSite, metadata.sourceNovelId)
  return { novel, library, job, queued: job.status === 'PENDING' ? 1 : 0, indexed: 0, pageCount: Number(metadata.wordCountLabel?.match(/\d+/)?.[0] || 0) }
}

export async function processMangaDownloadJob(jobId: string) {
  const job = await prisma.scrapeJob.update({ where: { id: jobId }, data: { status: 'RUNNING', startedAt: new Date(), attempts: { increment: 1 }, error: null } })
  if (!job.novelId) throw new Error('Manga download job has no gallery')
  let novel = await prisma.novel.findUniqueOrThrow({ where: { id: job.novelId } })
  const chapter = isBridgeSource(novel.sourceSite) && deferredJobChapter(job.payload)
  const fallback = torrentFallbackReason(job.payload)
  const selectedIds = chapter
    ? await prepareExtensionDownload(job.id, novel, chapter)
    : payloadChapterIds(job.payload) ?? (fallback ? await prepareGalleryImages(job.id, novel, fallback) : [])
  const selectedPages = await prisma.mangaPage.findMany({
    where: { novelId: novel.id, id: { in: selectedIds } },
    orderBy: { position: 'asc' }
  })
  const pages = selectedPages.filter(page => page.downloadStatus !== 'COMPLETED')
  let progress = selectedPages.length - pages.length
  if (progress !== job.progress || selectedPages.length !== job.total) {
    await prisma.scrapeJob.update({ where: { id:job.id }, data: { progress, total:selectedPages.length } })
  }
  let failed = 0
  try {
    let lastHitomiRefresh = 0
    if (pages.length && novel.sourceSite === 'hitomi') {
      await refreshSourceDownloadPages(novel.sourceSite, novel.sourceNovelId, pages)
      lastHitomiRefresh = Date.now()
    }
    for (const page of pages) {
      try {
        // Long-running jobs may outlive Hitomi's current image routing generation.
        if (novel.sourceSite === 'hitomi' && Date.now() - lastHitomiRefresh > 5 * 60_000) {
          await refreshSourceDownloadPages(novel.sourceSite, novel.sourceNovelId, pages.slice(pages.indexOf(page)))
          lastHitomiRefresh = Date.now()
        }
        await prisma.mangaPage.update({ where: { id: page.id }, data: { downloadStatus: 'DOWNLOADING', error: null } })
        const headers = { referer: novel.sourceUrl, accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' }
        let binary: Buffer
        try { binary = await sourceAsset(novel.sourceSite, page.sourceUrl, headers.referer, 'download') }
        catch (error) {
          if (!/HTTP 404/.test(error instanceof Error ? error.message : '') || Date.now() - lastHitomiRefresh < 60_000) throw error
          await refreshSourceDownloadPages(novel.sourceSite, novel.sourceNovelId, pages.slice(pages.indexOf(page)))
          lastHitomiRefresh = Date.now()
          binary = await sourceAsset(novel.sourceSite, page.sourceUrl, headers.referer, 'download')
        }
        const imagePath = mangaPagePath(novel, page, fallback ? binary : undefined)
        await writeAtomic(imagePath, binary)
        if (!novel.coverPath) novel = await prisma.novel.update({ where: { id: novel.id }, data: { coverPath: imagePath } })
        await prisma.mangaPage.update({ where: { id: page.id }, data: { imagePath, downloadStatus: 'COMPLETED', downloadedAt: new Date(), error: null } })
        progress += 1
      } catch (error) {
        const failure = jobFailure(error)
        if (failure.status !== 'FAILED') {
          await prisma.$transaction([
            prisma.mangaPage.updateMany({ where: { id: page.id, downloadStatus: 'DOWNLOADING' }, data: { downloadStatus: 'PENDING' } }),
            prisma.scrapeJob.update({ where: { id: job.id }, data: { ...failure, progress } })
          ])
          return
        }
        failed++
        await prisma.mangaPage.update({ where: { id: page.id }, data: { downloadStatus: 'FAILED', error: error instanceof Error ? error.message : String(error) } })
      }
      await prisma.scrapeJob.update({ where: { id: job.id }, data: { progress } })
      await paceDownload(novel.sourceSite, 350)
    }
    await prisma.$transaction([
      prisma.scrapeJob.update({ where: { id: job.id }, data: { status: failed ? 'PARTIAL' : 'COMPLETED', completedAt: new Date(), error: failed ? `${failed} pages failed` : null } }),
      prisma.novel.update({ where: { id: novel.id }, data: { lastScrapedAt: new Date() } })
    ])
  } catch (error) {
    await prisma.scrapeJob.update({ where: { id: job.id }, data: jobFailure(error) })
    throw error
  }
}

export async function processScrapeJob(jobId: string) {
  const job = await prisma.scrapeJob.update({ where: { id: jobId }, data: { status: 'RUNNING', startedAt: new Date(), attempts: { increment: 1 }, error: null } })
  if (!job.novelId) throw new Error('Scrape job has no novel')
  const novel = await prisma.novel.findUniqueOrThrow({ where: { id: job.novelId } })
  const selectedIds = payloadChapterIds(job.payload)
  const scope = { novelId:novel.id, ...(selectedIds ? { id:{ in:selectedIds } } : {}) }
  const [chapters, completed, skipped] = await prisma.$transaction([
    prisma.chapter.findMany({ where: { ...scope, scrapeStatus:{ in:unfinishedChapterStates } }, orderBy:{ position:'asc' } }),
    prisma.chapter.count({ where: { ...scope, scrapeStatus:'COMPLETED' } }),
    prisma.chapter.count({ where: { ...scope, scrapeStatus:'UNAVAILABLE' } })
  ])
  let progress = completed
  let unavailable = skipped
  const total = completed + chapters.length + skipped
  if (progress !== job.progress || total !== job.total) {
    await prisma.scrapeJob.update({ where: { id:job.id }, data: { progress, total } })
  }
  try {
    for (const chapter of chapters) {
      let downloaded = false
      try {
        await prisma.chapter.update({ where: { id: chapter.id }, data: { scrapeStatus: 'DOWNLOADING', scrapeError: null } })
        const parsed = z.object({ titleOriginal: z.string().min(1), paragraphs: z.array(z.string()).min(1), publishedAt: z.coerce.date().nullable() }).parse(await invokeSource(novel.sourceSite, 'chapter', { id: chapter.sourceChapterId, url: chapter.sourceUrl, bookId: novel.sourceNovelId }))
        const markdown = chapterMarkdown(parsed.titleOriginal, parsed.paragraphs)
        const sourceHash = sha256(markdown)
        const sourcePath = resolve(chapterDirectory(novel, chapter), 'source.md')
        await writeAtomic(sourcePath, markdown)
        const currentTranslation = await prisma.translation.findUnique({ where: { chapterId_targetLanguage: { chapterId: chapter.id, targetLanguage: novel.targetLanguage } } })
        const translationStatus = chapter.kind === 'ANNOUNCEMENT'
          ? 'SKIPPED'
          : currentTranslation?.status === 'SKIPPED'
            ? 'NOT_STARTED'
            : currentTranslation?.sourceHash && currentTranslation.sourceHash !== sourceHash
              ? 'SOURCE_CHANGED'
              : currentTranslation?.status || 'NOT_STARTED'
        await prisma.$transaction([
          prisma.chapter.update({ where: { id: chapter.id }, data: { titleOriginal: parsed.titleOriginal, sourcePath, sourceHash, sourcePublishedAt: parsed.publishedAt, scrapeStatus: 'COMPLETED', scrapeError: null, scrapedAt: new Date() } }),
          prisma.translation.upsert({ where: { chapterId_targetLanguage: { chapterId: chapter.id, targetLanguage: novel.targetLanguage } }, create: { chapterId: chapter.id, targetLanguage: novel.targetLanguage, status: translationStatus }, update: { status: translationStatus } })
        ])
        downloaded = true
        progress += 1
      } catch (error) {
        const failure = jobFailure(error)
        if (failure.status !== 'FAILED') {
          await prisma.$transaction([
            prisma.chapter.updateMany({ where: { id: chapter.id, scrapeStatus: 'DOWNLOADING' }, data: { scrapeStatus: 'PENDING' } }),
            prisma.scrapeJob.update({ where: { id: job.id }, data: { ...failure, progress } })
          ])
          return
        }
        const restricted = unavailableChapter(error)
        if (restricted) unavailable++
        await prisma.chapter.update({ where: { id: chapter.id }, data: restricted
          ? { scrapeStatus: 'UNAVAILABLE', scrapeError: 'The source does not offer this chapter for web reading.' }
          : { scrapeStatus: 'FAILED', scrapeError: error instanceof Error ? error.message : String(error) } })
      }
      if (downloaded && shouldTranslateAfterDownload(job.payload) && chapter.kind !== 'ANNOUNCEMENT') {
        await queueNovelTranslations(novel.id, [chapter.id])
      }
      await prisma.scrapeJob.update({ where: { id: job.id }, data: { progress } })
    }
    const failed = await prisma.chapter.count({ where: { ...scope, scrapeStatus:'FAILED' } })
    const status = failed ? 'PARTIAL' : unavailable ? (progress ? 'COMPLETED_WITH_SKIPS' : 'UNAVAILABLE') : 'COMPLETED'
    const note = [
      failed && `${failed} chapters failed`,
      unavailable && `${unavailable} ${unavailable === 1 ? 'chapter' : 'chapters'} unavailable at the source`
    ].filter(Boolean).join(' · ')
    await prisma.scrapeJob.update({ where: { id: job.id }, data: { status, completedAt: new Date(), error: note || null } })
    if (shouldTranslateAfterDownload(job.payload) && selectedIds?.length) {
      await queueNovelTranslations(novel.id, selectedIds)
    }
    const updatedNovel = await prisma.novel.update({ where: { id: novel.id }, data: { lastScrapedAt: new Date() } })
    await writeNovelMetadata(updatedNovel, await prisma.chapter.count({ where: { novelId: novel.id } }))
  } catch (error) {
    await prisma.scrapeJob.update({ where: { id: job.id }, data: jobFailure(error) })
    throw error
  }
}

export async function bookmarkSource(source: string, id: string, libraryId?: string) {
  const manifest = await sourceManifest(source)
  const metadata = await fetchSourceMetadata(source, id)
  if (manifest.mediaType === 'MANGA') return bookmarkAdultManga(metadata, libraryId)
  const novel = await upsertSourceNovel(metadata)
  const library = await putNovelInSourceLibrary(novel.id, source, libraryId)
  await queueMetadata(novel)
  return { novel, library }
}
export async function queueSourceDownload(source: string, id: string, ids?: string[], libraryId?: string) {
  const manifest = await sourceManifest(source)
  if (manifest.mediaType !== 'MANGA') return queueNovelDownload(source, id, ids, libraryId)
  const metadata = await fetchSourceMetadata(source, id)
  return manifest.capabilities.includes('torrent') ? queueTorrentMangaDownload(metadata, ids, libraryId) : queueAdultMangaDownload(metadata, ids, libraryId)
}
