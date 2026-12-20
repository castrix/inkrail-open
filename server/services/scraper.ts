import { createError } from 'h3'
import { beginJob, checkCancellation, finishCancellation } from './job-cancellation'
import { indexNovelChapters } from './novel-indexing'
import { jobFailure, unavailableChapter } from './job-error'
import { payloadChapterIds, torrentFallbackReason, unfinishedChapterStates } from '../../shared/utils/job-payload'
import { queueMetadata, refreshTranslation } from './novel-metadata'
import { defaultTarget } from './dictionary/language'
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
import { downloadBatch, transferFailure } from './download-batch'
import { reservedDownloadStates } from './manga-job-scope'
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
  if (existing) {
    const current = await prisma.novel.update({ where: { id: existing.id }, data: metadata })
    await refreshTranslation(existing, current)
    return current
  }
  return prisma.novel.create({ data: { ...metadata, targetLanguage: defaultTarget(), slug: await availableSlug(metadata) } })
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
      const locator = !isBridgeSource(novel.sourceSite) && sourceUrl.includes('#inkrail-page=')
      const coverPath = mangaCoverPath(novel, sourceUrl, locator ? binary : undefined)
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
  const [metadata, { parsed, transport }] = await Promise.all([
    fetchSourceMetadata(source, sourceNovelId),
    fetchSourceDirectory(source, sourceNovelId)
  ])
  const novel = await upsertSourceNovel(metadata)
  const { added, chapterIds, job } = await indexNovelChapters(novel.id, parsed.chapters, {
    sync:true, translate:options.translateNewChapters === true
  })
  rememberNovelDirectory(novel.id, parsed.chapters)
  await writeNovelMetadata(novel, parsed.chapters.length)
  return {
    novelId: novel.id,
    total: parsed.chapters.length,
    added,
    queued: chapterIds.length,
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
  const [metadata, { parsed, transport }] = await Promise.all([
    fetchSourceMetadata(source, sourceNovelId),
    fetchSourceDirectory(source, sourceNovelId, { recent:true, requiredIds:sourceChapterIds })
  ])
  const requested = sourceChapterIds?.length ? new Set(sourceChapterIds) : null
  const references = parsed.chapters.filter(chapter => !requested || requested.has(chapter.sourceChapterId))
  if (requested && references.length !== requested.size) throw createError({ statusCode: 404, statusMessage: 'One or more chapters were not found at the source' })
  const novel = await upsertSourceNovel(metadata)
  if (!(await prisma.libraryNovel.findFirst({ where: { novelId: novel.id } }))) {
    await putNovelInSourceLibrary(novel.id, source, libraryId)
    await queueMetadata(novel)
  }
  rememberNovelDirectory(novel.id, parsed.chapters)

  const { chapters, chapterIds, job } = await indexNovelChapters(novel.id, references, {
    sync:false, retrySingle:requested?.size === 1
  })
  const queuedIds = new Set(chapterIds)
  await writeNovelMetadata(novel, await prisma.chapter.count({ where: { novelId: novel.id } }))
  return {
    novel, job, queued: chapterIds.length, indexed: chapters.length, directoryCount: parsed.chapters.length, transport,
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
      // Prisma merges large SQLite IN queries in memory. It needs the sort
      // field in every projected row, even when the caller only needs IDs.
      select: { id: true, downloadStatus: true, position: true },
      orderBy: { position: 'asc' }
    })
  }, { timeout: 30_000 })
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
  if (metadata.mangaAvailability) {
    throw createError({ statusCode: 409, statusMessage: 'No downloadable chapters in this language. Open the title to see available editions.' })
  }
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
    const activeJobs = await transaction.scrapeJob.findMany({ where: { novelId: novel.id, type: 'DOWNLOAD_MANGA', status: { in: reservedDownloadStates } }, select: { payload: true } })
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
  const job = await beginJob(jobId)
  if (!job) return
  if (!job.novelId) throw new Error('Manga download job has no gallery')
  const novel = await prisma.novel.findUniqueOrThrow({ where: { id: job.novelId } })
  const chapter = deferredJobChapter(job.payload)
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
  const held = new Map<unknown, string>()
  let failed = 0
  try {
    let lastRefresh = 0
    let refreshing: Promise<void> | undefined
    const outstanding = new Set(pages)
    function refresh() {
      return refreshing ??= refreshSourceDownloadPages(novel.sourceSite, novel.sourceNovelId, [...outstanding])
        .then(() => { lastRefresh = Date.now() })
        .finally(() => { refreshing = undefined })
    }
    if (pages.length && novel.sourceSite === 'hitomi') {
      await checkCancellation(job.id)
      await refresh()
    }
    await downloadBatch(novel.sourceSite, pages, 4, async (page, index) => {
      await checkCancellation(job.id)
      try {
        if (novel.sourceSite === 'hitomi' && Date.now() - lastRefresh > 5 * 60_000) await refresh()
        const generation = lastRefresh
        await prisma.mangaPage.update({ where: { id: page.id }, data: { downloadStatus: 'DOWNLOADING', error: null } })
        const headers = { referer: novel.sourceUrl, accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' }
        let binary: Buffer
        try { binary = await sourceAsset(novel.sourceSite, page.sourceUrl, headers.referer, 'download') }
        catch (error) {
          if (!/HTTP 404/.test(error instanceof Error ? error.message : '')) throw error
          if (generation === lastRefresh) {
            if (Date.now() - lastRefresh < 60_000) throw error
            await refresh()
          }
          binary = await sourceAsset(novel.sourceSite, page.sourceUrl, headers.referer, 'download')
        }
        // A native page locator identifies a page, not its eventual image format.
        const locator = !isBridgeSource(novel.sourceSite) && page.sourceUrl.includes('#inkrail-page=')
        const imagePath = mangaPagePath(novel, page, fallback || locator ? binary : undefined)
        await writeAtomic(imagePath, binary)
        if (!novel.coverPath) {
          await prisma.novel.updateMany({where:{id:novel.id,coverPath:null},data:{coverPath:imagePath}})
          novel.coverPath = imagePath
        }
        await prisma.$transaction([
          prisma.mangaPage.update({ where: { id: page.id }, data: { imagePath, downloadStatus: 'COMPLETED', downloadedAt: new Date(), error: null } }),
          prisma.scrapeJob.update({ where:{id:job.id}, data:{progress:{increment:1}} })
        ])
        progress++
      } catch (error) {
        if (transferFailure(novel.sourceSite, error).status !== 'FAILED') {
          held.set(error, 'Page ' + page.position)
          await prisma.mangaPage.updateMany({ where: { id: page.id, downloadStatus: 'DOWNLOADING' }, data: { downloadStatus: 'PENDING' } })
          throw error
        }
        failed++
        await prisma.mangaPage.update({ where: { id: page.id }, data: { downloadStatus: 'FAILED', error: error instanceof Error ? error.message : String(error) } })
      } finally { outstanding.delete(page) }
      if (index + 1 < pages.length || isBridgeSource(novel.sourceSite)) await paceDownload(novel.sourceSite, 350)
    })
    await prisma.$transaction([
      prisma.scrapeJob.update({ where: { id: job.id, status:'RUNNING' }, data: { status: failed ? 'PARTIAL' : 'COMPLETED', completedAt: new Date(), error: failed ? `${failed} pages failed` : null } }),
      prisma.novel.update({ where: { id: novel.id }, data: { lastScrapedAt: new Date() } })
    ])
  } catch (error) {
    if (await finishCancellation(job.id)) return
    const failure = transferFailure(novel.sourceSite, error, held.get(error))
    await prisma.scrapeJob.updateMany({ where:{id:job.id,status:'RUNNING'}, data:{...failure, progress} })
    if (failure.status === 'FAILED') throw error
  }
}

export async function processScrapeJob(jobId: string) {
  const job = await beginJob(jobId)
  if (!job) return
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
  const translate = shouldTranslateAfterDownload(job.payload)
  // The selected IDs include chapters saved before an interrupted handoff.
  // Remove successful handoffs so the final pass cannot requeue a canceled job.
  const outstanding = new Set(translate ? selectedIds || [] : [])
  let deferQueue = false
  const held = new Map<unknown, string>()
  const total = completed + chapters.length + skipped
  if (progress !== job.progress || total !== job.total) {
    await prisma.scrapeJob.update({ where: { id:job.id }, data: { progress, total } })
  }
  try {
    await downloadBatch(novel.sourceSite, chapters, 3, async chapter => {
      await checkCancellation(job.id)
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
          prisma.translation.upsert({ where: { chapterId_targetLanguage: { chapterId: chapter.id, targetLanguage: novel.targetLanguage } }, create: { chapterId: chapter.id, targetLanguage: novel.targetLanguage, status: translationStatus }, update: { status: translationStatus } }),
          prisma.scrapeJob.update({ where:{id:job.id}, data:{progress:{increment:1}} })
        ])
        downloaded = true
        progress += 1
      } catch (error) {
        if (transferFailure(novel.sourceSite, error).status !== 'FAILED') {
          held.set(error, 'Chapter ' + chapter.position)
          await prisma.chapter.updateMany({ where: { id: chapter.id, scrapeStatus: 'DOWNLOADING' }, data: { scrapeStatus: 'PENDING' } })
          throw error
        }
        const restricted = unavailableChapter(error)
        if (restricted) unavailable++
        await prisma.chapter.update({ where: { id: chapter.id }, data: restricted
          ? { scrapeStatus: 'UNAVAILABLE', scrapeError: 'The source does not offer this chapter for web reading.' }
          : { scrapeStatus: 'FAILED', scrapeError: error instanceof Error ? error.message : String(error) } })
      }
      if (downloaded && translate && !deferQueue && chapter.kind !== 'ANNOUNCEMENT') {
        await checkCancellation(job.id)
        try {
          await queueNovelTranslations(novel.id, [chapter.id])
          outstanding.delete(chapter.id)
        } catch (error) {
          if (!selectedIds?.length) throw error
          // Finish downloading the selected sources before retrying the queue.
          deferQueue = true
        }
      }
    })
    const failed = await prisma.chapter.count({ where: { ...scope, scrapeStatus:'FAILED' } })
    let queueFailed = false
    if (outstanding.size) {
      await checkCancellation(job.id)
      try { await queueNovelTranslations(novel.id, [...outstanding]) }
      catch { queueFailed = true }
    }
    const status = failed || queueFailed ? 'PARTIAL' : unavailable ? (progress ? 'COMPLETED_WITH_SKIPS' : 'UNAVAILABLE') : 'COMPLETED'
    const note = [
      queueFailed && 'Could not queue translations. Resume to retry. Saved chapters will be kept.',
      failed && `${failed} chapters failed`,
      unavailable && `${unavailable} ${unavailable === 1 ? 'chapter' : 'chapters'} unavailable at the source`
    ].filter(Boolean).join(' · ')
    await prisma.scrapeJob.update({ where: { id: job.id, status:'RUNNING' }, data: { status, completedAt: new Date(), error: note || null } })
    const updatedNovel = await prisma.novel.update({ where: { id: novel.id }, data: { lastScrapedAt: new Date() } })
    await writeNovelMetadata(updatedNovel, await prisma.chapter.count({ where: { novelId: novel.id } }))
  } catch (error) {
    if (await finishCancellation(job.id)) return
    const failure = transferFailure(novel.sourceSite, error, held.get(error))
    await prisma.scrapeJob.updateMany({ where:{id:job.id,status:'RUNNING'}, data:{...failure, progress} })
    if (failure.status === 'FAILED') throw error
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
