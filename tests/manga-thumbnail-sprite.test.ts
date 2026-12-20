import { expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { mangaStreamImage } from '../server/services/manga-stream'
import { parseSourcePages } from '../server/services/manga-pages'

const { sourceAsset } = vi.hoisted(() => ({ sourceAsset: vi.fn() }))
vi.mock('../server/services/extensions', () => ({ sourceAsset }))
vi.mock('../server/services/sources', () => ({}))
vi.mock('../server/services/native-chapter-pages', () => ({}))

it('serves individual crops and still serves the uncropped source original', async () => {
  const url = 'https://example.test/sprite.png'
  const original = 'https://example.test/original.png'
  const make = (r: number, g: number) => sharp({ create: { width: 40, height: 40, channels: 3, background: { r, g, b: 0 } } }).png().toBuffer()
  const [red, green] = await Promise.all([make(255, 0), make(0, 255)])
  const sheet = await sharp({ create: { width: 80, height: 40, channels: 3, background: 'black' } }).composite([{ input: red, left: 0, top: 0 }, { input: green, left: 40, top: 0 }]).png().toBuffer()
  sourceAsset.mockImplementation(async (_source, target) => target === url ? sheet : red)
  const pages = parseSourcePages([0, 40].map((left, i) => ({ sourcePageId: String(i), sourceUrl: original, thumbnailUrl: url, position: i + 1, thumbnailCrop: { left, top: 0, width: 40, height: 40 } })))
  const route = { sourceSite: 'ehentai', id: 'fixture-sprite' }
  for (const [i, page] of pages.entries()) {
    for (const webp of [false, true]) {
      const image = await mangaStreamImage(route, original, page, true, webp)
      const { data, info } = await sharp(image.binary).raw().toBuffer({ resolveWithObject: true })
      expect([info.width, info.height]).toEqual([40, 40])
      expect(data[i]).toBeGreaterThan(235)
      expect(data[1 - i]).toBeLessThan(20)
    }
  }
  expect(sourceAsset).toHaveBeenCalledTimes(1)
  const image = await mangaStreamImage(route, original, pages[1], false, true)
  expect(image.binary).toEqual(red)
})
