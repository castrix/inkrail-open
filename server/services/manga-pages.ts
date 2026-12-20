import { z } from 'zod'

const ref = z.string().min(1).max(500)
const url = z.string().url().refine(value => ['http:', 'https:'].includes(new URL(value).protocol))
const pageSchema = z.object({ sourcePageId: ref, sourceUrl: url, thumbnailUrl: url, thumbnailCrop: z.object({
  left: z.number().int().min(0).max(32768), top: z.number().int().min(0).max(32768),
  width: z.number().int().min(1).max(2048), height: z.number().int().min(1).max(2048)
}).optional(), position: z.number().int().positive() })

export function parseSourcePages(input: unknown) {
  const pages = z.array(pageSchema).parse(input)
  if (new Set(pages.map(p => p.sourcePageId)).size !== pages.length || new Set(pages.map(p => p.position)).size !== pages.length) throw new Error('Duplicate manga pages')
  return pages
}

// An external directory is for user-initiated navigation only. Its links
// never become download, preview or reader URLs.
const publisherLink = z.string().max(2048).url().refine(value => {
  if (!URL.canParse(value)) return false
  const link = new URL(value)
  return link.protocol === 'https:' && !link.username && !link.password && !link.port
})
export const mangaAvailabilitySchema = z.object({
  editions: z.array(z.object({
    language: z.string().regex(/^[a-z]{2,3}(?:-[a-z]{2,4})?$/i), sourceNovelId: ref
  })).max(256),
  externalChapters: z.array(z.object({
    titleOriginal: z.string().min(1).max(1000), url: publisherLink
  })).max(10000)
})
