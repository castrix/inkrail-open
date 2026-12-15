import { expect, it } from 'vitest'
import { baiduDelivery, baiduPage } from '../shared/utils/baidu-stream'
import { rasterContentType } from '../shared/utils/raster-format'
import { imageContentType } from '../server/utils/image-format'

it('labels only Inkrail CDN requests and only prepares image pages as blobs', () => {
  const base = '/api/manga/pages/abc/'
  for (const flag of ['delivery=baidu', 'cloudZip=1']) {
    expect(baiduDelivery(base + 'image?v=1&' + flag)).toBe(true)
    expect(baiduPage(base + 'image?' + flag + '&v=1')).toBe(true)
    expect(baiduDelivery(base + 'media?v=1&' + flag)).toBe(true)
    expect(baiduPage(base + 'media?v=1&' + flag)).toBe(false)
  }
  for (const url of [undefined, base + 'image?v=1', base + 'image?delivery=baidu2', '/api/browse/page?delivery=baidu']) {
    expect(baiduDelivery(url)).toBe(false)
    expect(baiduPage(url)).toBe(false)
  }
})

it.each([
  ['ffd8ff', 'image/jpeg'], ['89504e470d0a1a0a', 'image/png'],
  ['474946383961', 'image/gif'], ['474946383761', 'image/gif'],
  ['524946460000000057454250', 'image/webp'], ['000000206674797061766966', 'image/avif']
])('uses the same %s signature for fetched and stored images', (hex, expected) => {
  const bytes = Buffer.from(hex, 'hex')
  expect(rasterContentType(Uint8Array.from(bytes), 'image/jpeg')).toBe(expected)
  expect(imageContentType(bytes, 'book/thumb.jpg')).toBe(expected)
})

it('keeps a supported fallback for missing or incomplete signatures', () => {
  expect(rasterContentType(new Uint8Array([0xff]), 'image/png')).toBe('image/png')
  expect(imageContentType(Buffer.from('RIFF'), 'art.gif?v=1')).toBe('image/gif')
  expect(imageContentType(Buffer.alloc(0), 'no-extension')).toBe('image/jpeg')
})
