import { describe, expect, it } from 'vitest'
import { archiveGroup, archiveSize, archiveStatus } from '../shared/utils/archive-collection'
import { archiveLinkInfo } from '../shared/utils/archive-links'

describe('Archive Collection', () => {
  it('identifies a source without showing URL credentials, tracking or fragments', () => {
    expect(archiveLinkInfo('https://files.example.org/Beach%20day.mp4?token=private#private')).toEqual({
      site: null, source: 'files.example.org', title: 'Beach day.mp4', kind: 'video'
    })
    expect(archiveLinkInfo('https://www.filester.gg/d/xyz?token=private')).toMatchObject({ title: 'Filester · xyz', kind: 'archive' })
    expect(archiveLinkInfo('https://www.instagram.com/reel/123456/?tag=private')).toMatchObject({ site: 'instagram', title: 'Instagram post · 123456' })
    expect(archiveLinkInfo('https://x.com/inkrail/status/890').site).toBe('x')
    expect(archiveLinkInfo('https://fb.watch/abc123/').site).toBe('facebook')
    expect(archiveLinkInfo('https://files.example.org/%zz.ogg').kind).toBe('audio')
    expect(archiveLinkInfo('not a URL').title).toBe('Archive download')
  })
  it('distinguishes a queued or indexing job from a saved or canceled one', () => {
    const status = (progress: number, total: number) => archiveStatus({ status: 'RUNNING', progress, total })
    expect(status(0, 0)).toBe('Downloading')
    expect(status(53, 100)).toBe('Downloading')
    expect(status(100, 100)).toBe('Indexing media')
    expect(archiveGroup('PENDING')).toBe('active')
    expect(archiveGroup('CANCEL_REQUESTED')).toBe('active')
    expect(archiveGroup('CANCELED')).toBe('canceled')
    expect(archiveGroup('FAILED')).toBe('failed')
    expect(archiveGroup('COMPLETED')).toBe('saved')
    expect(archiveSize(640)).toBe('640 KB')
    expect(archiveSize(2048)).toBe('2.0 MB')
    expect(archiveSize(1024 ** 2)).toBe('1.00 GB')
  })
})
