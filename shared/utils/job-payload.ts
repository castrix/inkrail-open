export const sourceJobTypes = ['SCRAPE_CHAPTERS', 'DOWNLOAD_MANGA', 'DOWNLOAD_TORRENT']
export const finishedJobStates = ['COMPLETED', 'CANCELED', 'UNAVAILABLE', 'COMPLETED_WITH_SKIPS']
export const unfinishedChapterStates = ['PENDING','FAILED','DOWNLOADING']

export function skinScanPayload(profileId:string, generateInitial=false) {
  return generateInitial ? JSON.stringify({initialFor:profileId}) : profileId
}

export function skinScanProfile(payload:string) {
  if (payload.startsWith('{')) {
    try {
      const id=JSON.parse(payload).initialFor
      if (typeof id==='string' && id) return id
    } catch { /* Let normal profile lookup reject invalid input. */ }
  }
  return payload
}

export function payloadChapterIds(payload: string | null): string[] | null {
  if (!payload) return null
  try {
    const parsed = JSON.parse(payload)
    return Array.isArray(parsed?.chapterIds) ? parsed.chapterIds.filter((id: unknown): id is string => typeof id === 'string') : null
  } catch { return null }
}

export function torrentFallbackReason(payload: string | null): string | null {
  if (!payload?.includes('"torrentFallback"')) return null
  try {
    const reason = JSON.parse(payload)?.torrentFallback
    return typeof reason === 'string' ? reason : null
  } catch { return null }
}
