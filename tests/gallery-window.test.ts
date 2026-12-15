import { expect, it } from 'vitest'
import { galleryWindow } from '../shared/utils/gallery-window'
import { GalleryCache } from '../utils/gallery-cache'

it('reserves the complete gallery and excludes invisible image areas', () => {
  const view = galleryWindow(442, 3, 200, 146, -320, 350)
  expect(view).toEqual({start:0, end:21, visibleStart:0, visibleEnd:6, before:0, after:141*200})
  // Seeing just the footer on the first row or just the top border on the next row is not enough.
  const footer = galleryWindow(442, 3, 200, 146, 147, 201)
  expect(footer.visibleStart).toBe(3)
  expect(footer.visibleEnd).toBe(3)
  expect(galleryWindow(442, 3, 200, 146, 146.5, 201.5).visibleStart).toBe(0)
  expect(galleryWindow(442, 3, 200, 146, 146.5, 201.5).visibleEnd).toBe(6)
})

it.each([3,4,6,8])('keeps the same scroll extent and whole rows across jumps with %d columns', columns => {
  const count = 10003
  const pitch = 168.640625
  const height = Math.ceil(count / columns) * pitch
  for (const top of [-1820, -1, 0, 122.3, 2438, height/2, height - 681, height + 90]) {
    const v = galleryWindow(count, columns, pitch, 158.640625, top, top + 680)
    expect(v.start % columns).toBe(0)
    expect(v.start).toBeLessThanOrEqual(v.visibleStart)
    expect(v.end).toBeGreaterThanOrEqual(v.visibleEnd)
    expect(v.end-v.start).toBeLessThanOrEqual(10*columns)
    expect(v.before + Math.ceil((v.end-v.start) / columns)*pitch + v.after).toBe(height)
    expect(v.end).toBeLessThanOrEqual(count)
  }
  expect(galleryWindow(count, columns, pitch, 158, height - 720, height).visibleEnd).toBe(count)
})

it('keeps recent thumbnails within both the gallery count and compressed-byte budgets', () => {
  const cache = new GalleryCache()
  const image = new Blob(['thumbnail'])
  for (let i=1; i<=96; i++) cache.put(String(i), image)
  expect(cache.get('1')).toBe(image)
  cache.put('97', image)
  expect(cache.get('2')).toBeUndefined()
  const large = new Blob([new Uint8Array(7*1024*1024)])
  cache.put('a', large)
  cache.put('b', large)
  expect(cache.get('a')).toBeUndefined()
  expect(cache.get('b')).toBe(large)
  expect(cache.get('1')).toBeUndefined()
})
