import prisma from '../lib/prisma'
import { nativeChapterPages } from './native-chapter-pages'
import { nativePage } from './manga-job-scope'
import { isBridgeSource } from '../../shared/utils/tachiyomi'
import { fetchSourceMetadata } from './sources'

type DownloadPage = { id: string, sourcePageId: string, sourceUrl: string, thumbnailUrl: string | null }

// Only the unfinished pages selected by this job are changed. Completed files stay intact.
export async function refreshSourceDownloadPages(source: string, galleryId: string, pages: DownloadPage[]) {
  const metadata = await fetchSourceMetadata(source, galleryId, { forceRefresh: true })
  const references = new Map(metadata.pages.map(page => [page.sourcePageId, page]))
  if (metadata.deferredChapters && !isBridgeSource(source)) {
    const chapters = new Set(pages.map(page => nativePage.exec(page.sourcePageId)?.[1]))
    for (const chapter of chapters) {
      if (!chapter) throw new Error('Invalid page in chapter download')
      for (const ref of await nativeChapterPages(source, galleryId, chapter, true)) references.set(ref.sourcePageId, ref)
    }
  }
  const updates = pages.map(page => {
    const reference = references.get(page.sourcePageId)
    if (!reference) throw new Error(`Source page ${page.sourcePageId} is missing from the current gallery manifest`)
    return { page, reference }
  }).filter(({ page, reference }) =>
    page.sourceUrl !== reference.sourceUrl || page.thumbnailUrl !== (reference.thumbnailUrl || null))
  if (!updates.length) return
  await prisma.$transaction(updates.map(({ page, reference }) => prisma.mangaPage.updateMany({
    where: { id: page.id, downloadStatus: { not: 'COMPLETED' } },
    data: { sourceUrl: reference.sourceUrl, thumbnailUrl: reference.thumbnailUrl || null }
  })))
  for (const { page, reference } of updates) {
    page.sourceUrl = reference.sourceUrl
    page.thumbnailUrl = reference.thumbnailUrl || null
  }
}
