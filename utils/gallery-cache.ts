import type { InjectionKey } from 'vue'

// Only source previews use object URLs. Keep a short, per-gallery history of
// their compressed bytes so returning to a recent row needs no new transfer.
export class GalleryCache {
  private images = new Map<string, Blob>()
  private bytes = 0

  get(url: string) {
    const image = this.images.get(url)
    if (image) {
      this.images.delete(url)
      this.images.set(url, image)
    }
    return image
  }

  put(url: string, image: Blob) {
    const maxBytes = 12 * 1024 * 1024
    if (image.size > maxBytes) return
    this.bytes += image.size - (this.images.get(url)?.size || 0)
    this.images.set(url, image)
    while (this.bytes > maxBytes || this.images.size > 96) {
      const [key, oldest] = this.images.entries().next().value!
      this.images.delete(key)
      this.bytes -= oldest.size
    }
  }
}

export const galleryCacheKey: InjectionKey<GalleryCache> = Symbol('galleryPreviews')
