type CoverImage = { binary: Buffer; contentType: string }
const images = new Map<string, { image: CoverImage; expires: number }>()
const pending = new Map<string, Promise<CoverImage>>()
const maxBytes = 24 * 1024 * 1024
let bytes = 0

function existingImage(key: string) {
  const prior = images.get(key)
  if (prior) {
    images.delete(key)
    if (prior.expires > Date.now()) {
      images.set(key, prior)
      return Promise.resolve(prior.image)
    }
    bytes -= prior.image.binary.length
  }
  const existing = pending.get(key)
  return existing
}

export function cachedCoverImage(key: string, load: () => Promise<CoverImage>) {
  const existing = existingImage(key)
  if (existing) return existing
  const request = load().then(image => {
    if (image.binary.length <= maxBytes) {
      bytes += image.binary.length
      images.set(key, { image, expires: Date.now() + 5 * 60_000 })
      while (bytes > maxBytes || images.size > 512) {
        const [oldest, entry] = images.entries().next().value!
        images.delete(oldest)
        bytes -= entry.image.binary.length
      }
    }
    return image
  }).finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}

export function acceptsWebp(header?: string) {
  return header?.split(',').some(type => /^\s*image\/webp\s*(?:;|$)/i.test(type)
    && !/;\s*q\s*=\s*0(?:\.0*)?\s*(?:;|$)/i.test(type)) || false
}

// Keep the original and preview under distinct keys in the same byte-bounded
// cache. A concurrent reader can reuse the original without ever seeing WebP
// generated for the grid. Don't cache a second copy of a small thumbnail.
export async function cachedPreviewImage(key: string, load: () => Promise<CoverImage>) {
  const previewKey = 'webp384:' + key
  const preview = existingImage(previewKey)
  if (preview) return preview
  const original = await cachedCoverImage(key, load)
  if (original.binary.length < 72 * 1024 || original.contentType === 'image/gif') return original
  return cachedCoverImage(previewKey, async () => {
    try {
      const sharp = (await import('sharp')).default
      const image = sharp(original.binary, { limitInputPixels: 32_000_000 })
      const info = await image.metadata()
      if ((info.pages || 1) > 1 || !['jpeg','png','webp','heif'].includes(info.format)) return original
      const binary = await image.rotate().resize(384, 560, { fit:'inside', withoutEnlargement:true })
        .webp({ quality:81, effort:2 }).toBuffer()
      if (binary.length < original.binary.length) return { binary, contentType:'image/webp' }
    } catch { /* A failed optional resize must not break a readable original. */ }
    return original
  })
}

export function originalOrLoad(key: string, load: () => Promise<CoverImage>) {
  return existingImage(key) || load()
}
