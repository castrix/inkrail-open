import { z } from 'zod'
import type { MangaPageReference } from '../../shared/scraper/types'
import { isBridgeSource } from '../../shared/utils/tachiyomi'
import { imageContentType } from '../utils/image-format'
import { cachedCoverImage, cachedPreviewImage, originalOrLoad } from './source-cover-images'
import { nativeChapterPages } from './native-chapter-pages'
import { indexedManga } from './sources'
import { sourceAsset, sourceManifest } from './extensions'
export async function mangaStreamMetadata(source: string, id: string) {
  const manifest = await sourceManifest(source)
  return indexedManga(source, id, manifest.version)
}
export async function mangaStreamPage(source: string, id: string, position: number, chapter?: string) {
  const metadata = await mangaStreamMetadata(source, id)
  if (chapter && (!metadata.deferredChapters || !metadata.mangaChapters?.some(c => c.sourceChapterId === chapter))) {
    throw createError({ statusCode: 404, statusMessage: 'Chapter not found' })
  }
  const page = chapter
    ? (await nativeChapterPages(source, id, chapter)).find(p => p.sourcePageId === chapter + ':' + position)
    : metadata.pages.find(p => p.position === position)
  if (!page) throw createError({ statusCode: 404, statusMessage: 'Manga page not found' })
  return { metadata, page }
}

export const galleryRoute = z.object({
  sourceSite: z.string().regex(/^[a-z][a-z0-9.-]{0,79}$/), id: z.string().min(1).max(500)
})

// A streamed preview and an individual image must use the same cache key,
// fallback URL and format. Only the original can be reused by the reader.
export function mangaStreamImage(route: z.infer<typeof galleryRoute>, referer: string, page: MangaPageReference, thumbnail: boolean, webp: boolean) {
  const url = thumbnail ? page.thumbnailUrl : page.sourceUrl
  const crop = thumbnail ? page.thumbnailCrop : undefined
  const key = JSON.stringify([route.sourceSite, route.id, url, referer, ...(crop ? [crop.left, crop.top, crop.width, crop.height] : [])])
  const native = !isBridgeSource(route.sourceSite)
  async function loadImage() {
    let imageUrl = url
    let binary: Buffer
    try {
      if (crop) {
        const spriteKey = JSON.stringify(['thumbnail-sprite', route.sourceSite, route.id, url, referer])
        const shared = await cachedCoverImage(spriteKey, async () => {
          const binary = await sourceAsset(route.sourceSite, url, referer)
          return { binary, contentType: imageContentType(binary, url) }
        })
        binary = shared.binary
        const sharp = (await import('sharp')).default
        const sprite = sharp(binary, { limitInputPixels: 32_000_000 })
        const info = await sprite.metadata()
        if (!['jpeg', 'webp', 'png', 'gif', 'heif', 'avif'].includes(info.format ?? '') ||
          !info.width || !info.height || crop.left + crop.width > info.width || crop.top + crop.height > info.height) {
          throw new Error('Invalid thumbnail sprite crop')
        }
        binary = await sprite.extract(crop).png().toBuffer()
      } else binary = await sourceAsset(route.sourceSite, imageUrl, referer)
    }
    catch (error) {
      if (!thumbnail || imageUrl === page.sourceUrl) throw error
      imageUrl = page.sourceUrl
      binary = await sourceAsset(route.sourceSite, imageUrl, referer)
    }
    return { binary, contentType: imageContentType(binary, imageUrl) }
  }
  if (!thumbnail) return native ? originalOrLoad(key, loadImage) : loadImage()
  const cache = native && webp ? cachedPreviewImage : cachedCoverImage
  return cache(key, loadImage)
}
