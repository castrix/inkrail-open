import type { ArchiveSocialSignIn } from './archive-social-sign-in'

export type ArchiveEntry = {
  id: string
  status: string
  createdAt: string
  progress: number
  total: number
  error: string | null
  source: string
  site: ArchiveSocialSignIn | null
  kind: 'archive' | 'post' | 'video' | 'audio' | 'image'
  title: string
  slug: string | null
  thread: { number: string | number, path: string } | null
  offlineOnly: boolean
}

export type ArchiveCollection = {
  owner: boolean
  libraryId: string | null
  truncated: boolean
  jobs: ArchiveEntry[]
}

export const archiveFilters = {
  all: 'All', active: 'Active', saved: 'Saved', failed: 'Failed', canceled: 'Canceled'
} as const
export type ArchiveFilter = keyof typeof archiveFilters

export function archiveGroup(status: string): Exclude<ArchiveFilter, 'all'> {
  switch (status) {
    case 'PENDING': case 'RUNNING': case 'CANCEL_REQUESTED': case 'PAUSED':
    case 'WAITING_FOR_ACCESS': case 'RATE_LIMITED': return 'active'
    case 'COMPLETED': case 'COMPLETED_WITH_SKIPS': return 'saved'
    case 'CANCELED': return 'canceled'
    default: return 'failed'
  }
}

export function archiveStatus(job: Pick<ArchiveEntry, 'status' | 'progress' | 'total'>) {
  switch (job.status) {
    case 'PENDING': return 'Queued'
    case 'RUNNING': return job.total > 0 && job.progress >= job.total ? 'Indexing media' : 'Downloading'
    case 'CANCEL_REQUESTED': return 'Canceling'
    case 'WAITING_FOR_ACCESS': return 'Waiting for access'
    case 'RATE_LIMITED': return 'Rate limited'
    case 'PAUSED': return 'Paused'
    case 'PARTIAL': return 'Incomplete'
    case 'COMPLETED_WITH_SKIPS': return 'Saved with skips'
    case 'COMPLETED': return 'Saved'
    case 'CANCELED': return 'Canceled'
    case 'UNAVAILABLE': return 'Unavailable'
    case 'FAILED': return 'Failed'
    default: return 'Unknown status'
  }
}

// The archive worker reports KiB. Social posts may not have a byte count.
export function archiveSize(kib: number) {
  if (kib < 1024) return kib + ' KB'
  if (kib < 1024 ** 2) return (kib / 1024).toFixed(1) + ' MB'
  return (kib / 1024 ** 2).toFixed(2) + ' GB'
}
