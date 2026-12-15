import { payloadChapterIds } from '../../shared/utils/job-payload'
import { extensionReference } from '../../shared/utils/tachiyomi'

// A stopping or paused worker still owns its selection until it releases it.
export const reservedDownloadStates = ['PENDING', 'RUNNING', 'CANCEL_REQUESTED', 'PAUSED', 'WAITING_FOR_ACCESS', 'RATE_LIMITED']
const bridgePage = /^c(\d+)\.p([1-9]\d*)$/
export const nativePage = /^([1-9]\d{0,18}):([1-9]\d{0,8})$/
export function deferredPageParts(id: string) {
  return bridgePage.exec(id) || nativePage.exec(id)
}

export function deferredJobChapter(payload: string | null) {
  if (!payload?.startsWith('{')) return undefined
  try {
    const job = JSON.parse(payload)
    const id = job.nativeChapter ?? job.tachiyomiChapter
    if (typeof id === 'string' && extensionReference.test(id)) return id
  } catch { /* Older jobs have different payloads. */ }
  return undefined
}

// Page jobs store database page IDs. Chapter jobs are queued before a
// page list exists, so only the source chapter ID is stable across retries.
export function mangaJobScope(jobs: { payload: string | null }[]) {
  const pages = new Set<string>(), chapters = new Set<string>()
  for (const job of jobs) {
    const chapter = deferredJobChapter(job.payload)
    if (chapter) chapters.add(chapter)
    else for (const id of payloadChapterIds(job.payload) || []) pages.add(id)
  }
  return {
    pages, chapters,
    owns(page: { id?: string; sourcePageId: string }) {
      if (page.id && pages.has(page.id)) return true
      if (!chapters.size) return false
      const chapter = deferredPageParts(page.sourcePageId)?.[1]
      return !!chapter && chapters.has(chapter)
    }
  }
}
