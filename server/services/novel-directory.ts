import type { ChapterReference } from '~/shared/scraper/types'
import { fetchSourceDirectory } from './sources'

type Directory = { chapters: ChapterReference[], checkedAt: number, error: string, pending?: Promise<void> }
const directories = new Map<string, Directory>()
function trimDirectories(latest: string) {
  if (directories.size <= 50) return
  for (const [id, item] of directories) {
    if (id !== latest && !item.pending) directories.delete(id)
    if (directories.size <= 50) break
  }
}

// Downloads and manual sync have already fetched the remote list. Replace the
// entry so an older in-flight background check cannot overwrite this snapshot.
export function rememberNovelDirectory(id: string, chapters: ChapterReference[]) {
  directories.delete(id)
  directories.set(id, { chapters, checkedAt: Date.now(), error: '' })
  trimDirectories(id)
}
export function cachedNovelDirectory(id: string) { return directories.get(id)?.chapters || [] }
export function refreshNovelDirectory(id: string, source: string, sourceId: string, force = false) {
  let entry = directories.get(id)
  if (!entry) { entry = { chapters: [], checkedAt: 0, error: '' }; directories.set(id, entry) }
  if (!entry.pending && (force || Date.now() - entry.checkedAt > (entry.error ? 60_000 : 5 * 60_000))) {
    const current = entry
    current.error = ''
    current.pending = fetchSourceDirectory(source, sourceId).then(result => { current.chapters = result.parsed.chapters }).catch(() => {
      current.error = 'Could not check the source. Your local chapters are still available.'
    }).finally(() => {
      current.checkedAt = Date.now(); current.pending = undefined
      trimDirectories(id)
    })
  }
  return { pending: entry.pending, state: { refreshing: Boolean(entry.pending), checkedAt: entry.checkedAt, error: entry.error, total: entry.chapters.length } }
}
