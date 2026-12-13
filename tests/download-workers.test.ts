import { describe, it, expect } from 'vitest'
import { downloadWorkerScope, workerJobTypes } from '../shared/utils/download-workers'
describe('dynamic source worker scopes', () => {
 it('accepts externally installed source IDs and limits work to that source', () => expect(downloadWorkerScope('community.example')).toEqual({ type: { in: ['SCRAPE_CHAPTERS','DOWNLOAD_MANGA'] }, novel: { is: { sourceSite: 'community.example' } } }))
 it('rejects invalid source identifiers', () => expect(() => downloadWorkerScope('../escape')).toThrow())
})

it('assigns manga and torrent jobs to independent workers', () => {
  expect(workerJobTypes('torrent')).toEqual(['DOWNLOAD_TORRENT'])
  expect(workerJobTypes('manga')).toEqual(['DOWNLOAD_MANGA'])
  expect(workerJobTypes('scrape')).not.toContain('DOWNLOAD_TORRENT')
  expect(() => workerJobTypes('typo')).toThrow()
})
