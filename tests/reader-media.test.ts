import { describe, expect, it } from 'vitest'
import { mediaRange } from '../server/services/reader-media'
import { parseArchiveListing } from '../server/services/archive-files'
import { readerMedia } from '../shared/utils/reader-media'
describe('reader media', () => {
  it('indexes mixed and media-only archives in natural order', () => {
    const entries = parseArchiveListing(['10.webm', '2.mp3', '1.jpg', 'notes.txt', '__MACOSX/hidden.mp4'].map(name => `Path = ${name}\nSize = 123`).join('\n\n'))
    expect(entries.map(entry => readerMedia(entry.name)?.mediaType)).toEqual(['image', 'audio', 'video'])
    expect(parseArchiveListing('Path = clip.mp4\nSize = 100000000').length).toBe(1)
    expect(() => parseArchiveListing('Path = huge.mp4\nSize = 6000000000')).toThrow(/size limit/)
  })
  it('supplies browser content types', () => {
    expect(readerMedia('nested/CLIP.MP4')).toEqual({ mediaType: 'video', contentType: 'video/mp4' })
    expect(readerMedia('audio.m4a')).toEqual({ mediaType: 'audio', contentType: 'audio/mp4' })
    expect(readerMedia('notes.txt')).toBeUndefined()
  })
  it('handles full, open-ended, bounded, and suffix seek ranges', () => {
    expect(mediaRange(undefined, 100)).toBeUndefined()
    expect(mediaRange('bytes=20-', 100)).toEqual({ start: 20, end: 99 })
    expect(mediaRange('bytes=10-29', 100)).toEqual({ start: 10, end: 29 })
    expect(mediaRange('bytes=-12', 100)).toEqual({ start: 88, end: 99 })
    expect(mediaRange('bytes=90-999', 100)).toEqual({ start: 90, end: 99 })
    for (const header of ['bytes=100-', 'bytes=20-10', 'bytes=-0', 'bytes=0-1,5-6', 'bad', 'bytes=-']) expect(() => mediaRange(header, 100)).toThrow()
  })
})
