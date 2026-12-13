type CoverImage = { binary: Buffer; contentType: string }
const images = new Map<string, { image: CoverImage; expires: number }>()
const pending = new Map<string, Promise<CoverImage>>()
const maxBytes = 24 * 1024 * 1024
let bytes = 0

export function cachedCoverImage(key: string, load: () => Promise<CoverImage>) {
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
