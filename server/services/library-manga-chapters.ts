import { sourceManifest } from './extensions'
import { nativePage } from './manga-job-scope'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { novelDirectory, writeAtomic } from './storage'
import { mangaStreamMetadata } from './manga-stream'
import type { MangaChapterReference, MangaMetadata } from '../../shared/scraper/types'

type Title = { slug: string; sourceSite: string; sourceNovelId: string }
type Directory = {
  mangaAvailability?: MangaMetadata['mangaAvailability']
  deferredChapters?: boolean
  mangaChapters: MangaChapterReference[]
  pages: { sourcePageId: string; position: number }[]
}

export async function saveMangaDirectory(title: Title, metadata: MangaMetadata) {
  if (!metadata.mangaChapters?.length && !metadata.pages.length) {
    if (!metadata.mangaAvailability) return null
    // A publisher can remove releases after a reader saves them.
    const existing = await savedMangaDirectory(title)
    if (existing?.pages.length || existing?.mangaChapters.length) return existing
  }
  const directory: Directory = {
    ...(metadata.mangaAvailability && { mangaAvailability: metadata.mangaAvailability }),
    ...(metadata.deferredChapters ? { deferredChapters: true } : {}),
    mangaChapters: metadata.mangaChapters || [],
    pages: metadata.pages.map(({ sourcePageId, position }) => ({ sourcePageId, position }))
  }
  await writeAtomic(join(novelDirectory(title), 'manga-chapters.json'), JSON.stringify(directory))
  return directory
}

const restoring = new Map<string, Promise<Directory | null>>()

export async function savedMangaDirectory(title: Title) {
  if (title.sourceSite === 'archive') return null
  const path = join(novelDirectory(title), 'manga-chapters.json')
  let directory: Directory
  try { directory = JSON.parse(await readFile(path, 'utf8')) }
  catch (error: any) { if (error.code === 'ENOENT') return null; throw error }
  // Older native downloads already use chapter:page identifiers. Reuse
  // those files in place, without rewriting the user's saved directory.
  if (!directory.deferredChapters && directory.mangaChapters?.length &&
      nativePage.test(directory.pages?.[0]?.sourcePageId || '')) {
    const manifest = await sourceManifest(title.sourceSite).catch(() => null)
    if (manifest?.capabilities?.includes('chapterPages')) directory.deferredChapters = true
  }
  return directory
}

export async function libraryMangaDirectory(title: Title, restore = false) {
  const directory = await savedMangaDirectory(title)
  if (directory || title.sourceSite === 'archive') return directory
  const path = join(novelDirectory(title), 'manga-chapters.json')
  // These sources shipped chaptered titles before Inkrail saved the directory.
  if (!restore && !['manhwa18', 'mangadex'].includes(title.sourceSite)) return null
  const pending = restoring.get(path)
  if (pending) return pending
  const load = mangaStreamMetadata(title.sourceSite, title.sourceNovelId)
    .then(metadata => saveMangaDirectory(title, metadata))
    .catch(() => null)
    .finally(() => restoring.delete(path))
  restoring.set(path, load)
  return load
}
