import { z } from 'zod'
import { createError } from 'h3'
import { invokeSource, sourceManifest } from './extensions'
import { sourceRevision } from './source-revisions'
import { recentRequests } from './recent-requests'
import { reelBlockSet, reelUsername as creator } from './reel-blocks'
export { reelSourceId } from './reel-blocks'
import { reelModes, reelOrders, reelSorts, type ReelClip, type ReelFeed, type ReelSuggestions } from '../../shared/utils/reels'

export const clipId = z.string().regex(/^[a-z0-9_-]{1,128}$/)
const page = z.coerce.number().int().min(1).max(10000).default(1)
const tag = z.string().min(1).max(120)
const url = z.string().max(1024).url().refine(value => {
  const parsed = new URL(value)
  return parsed.protocol === 'https:' && !parsed.username && !parsed.password
})
export const clipSchema = z.object({
  id: clipId, username: creator, displayName: z.string().max(140), bio: z.string().max(4000),
  url, creatorUrl: url, description: z.string().max(4000), tags: z.array(tag).max(100),
  verified: z.boolean(), createdAt: z.number().nonnegative().max(8640000000000),
  likes: z.number().nonnegative(), views: z.number().nonnegative(),
  width: z.number().nonnegative(), height: z.number().nonnegative(), duration: z.number().nonnegative(),
  hasAudio: z.boolean(), hasHD: z.boolean(), hasPoster: z.boolean()
})
const feedSchema = z.object({
  clips: z.array(clipSchema).max(100), page, hasNext: z.boolean(), related: z.array(tag).max(40)
})
const suggestionSchema = z.object({
  items: z.array(z.object({ key: z.string().min(1).max(128), label: z.string().max(140),
    count: z.number().nonnegative(), verified: z.boolean().optional() })).max(100),
  hasNext: z.boolean()
})
export const feedQuery = z.object({ mode: z.enum(reelModes).default('explore'), q: z.string().trim().max(300).default(''),
  order: z.enum(reelOrders).default('trending'), page }).refine(value => {
  if (value.mode === 'clip') return clipId.safeParse(value.q).success && value.page === 1
  if (!reelSorts(value.mode).includes(value.order)) return false
  if (value.mode === 'creator') return creator.safeParse(value.q).success
  if (value.mode === 'niche') return /^[a-z0-9_-]{1,128}$/i.test(value.q)
  return value.mode === 'explore' ? !value.q : !!value.q
})
export const discoveryQuery = z.object({ kind: z.enum(['tags', 'creators', 'niches']), q: z.string().trim().max(120).default(''), page })

export async function reelManifest(source: string) {
  const manifest = await sourceManifest(source)
  if (manifest.mediaType !== 'REELS' || !manifest.capabilities.includes('reels')) {
    throw createError({ statusCode: 404, statusMessage: 'This source does not provide a video feed.' })
  }
  return manifest
}
const feeds = recentRequests<Omit<ReelFeed, 'clips'> & { clips: ReelClip[] }>(40, 30_000)
const suggestions = recentRequests<ReelSuggestions>(80, 120_000)
const clips = recentRequests<ReelClip>(800, 10 * 60_000)
const revision = (source: string, version: string) => [source, version, sourceRevision(source)].join(':') + ':'

export async function onlineFeed(source: string, query: z.infer<typeof feedQuery>) {
  const { version } = await reelManifest(source)
  if ((query.mode === 'creator' && (await reelBlockSet(source)).user(query.q)) ||
    (query.mode === 'tags' && query.q.split(',').some((await reelBlockSet(source)).tag))) {
    return { page: query.page, clips: [], related: [], hasNext: false }
  }
  const key = revision(source, version)
  const data = await feeds(key + JSON.stringify(query), async () => {
    const result = feedSchema.parse(await invokeSource(source, 'reels', { action: 'feed', ...query }))
    if (result.page !== query.page || result.clips.some(item =>
      query.mode === 'creator' && item.username.toLowerCase() !== query.q.toLowerCase() ||
      query.mode === 'clip' && item.id !== query.q)) throw new Error('Source returned a different feed.')
    return result
  })
  // Filter after the cache lookup so block and unblock apply to previously browsed pages too.
  const blocked = await reelBlockSet(source)
  const visible = data.clips.filter(item => !blocked.user(item.username) && !item.tags.some(blocked.tag))
  for (const clip of visible) clips.prime(key + clip.id, clip)
  return { ...data, clips: visible, related: data.related.filter(tag => !blocked.tag(tag)) }
}
export async function discoverReels(source: string, query: z.infer<typeof discoveryQuery>) {
  const { version } = await reelManifest(source)
  const result = await suggestions(revision(source, version) + JSON.stringify(query), async () =>
    suggestionSchema.parse(await invokeSource(source, 'reels', { action: 'discover', ...query })))
  const blocked = await reelBlockSet(source)
  return { ...result, items: result.items.filter(item => query.kind === 'creators'
    ? !blocked.user(item.key) : !blocked.tag(item.key) && !blocked.tag(item.label)) }
}

// The browser only supplies a clip ID. Persist the source's validated metadata, never user-supplied URLs or titles.
export async function reelDetail(source: string, id: string) {
  const manifest = await reelManifest(source)
  const clip = await clips(revision(source, manifest.version) + id, async () => {
    const item = clipSchema.parse(await invokeSource(source, 'reels', { action: 'clip', id }))
    if (item.id !== id) throw new Error('Source returned a different clip.')
    return item
  })
  if ([clip.creatorUrl, clip.url].some(url => new URL(url).origin !== new URL(manifest.baseUrl).origin)) {
    throw new Error('Unexpected source URL.')
  }
  return { manifest, clip }
}

// Share simultaneous range requests only. Hundreds of clips can be browsed in one session.
const transfers = new Map<string, Promise<any>>()
export function reelTransfer(source: string, id: string, quality: 'poster' | 'thumbnail' | 'sd' | 'hd', start: number, end: number, download=false) {
  const image = quality === 'poster' || quality === 'thumbnail'
  const request = image ? { action: 'poster', id, thumbnail: quality === 'thumbnail' } : { action: 'media', id, quality, start, end, ...(download?{purpose:'download'}:{}) }
  const key = JSON.stringify([source, sourceRevision(source), request])
  const pending = transfers.get(key)
  if (pending) return pending
  const result = invokeSource(source, 'reels', request).then(part => {
    if (image ? part?.kind !== 'image' : part?.kind !== 'video' || part.type !== 'video/mp4') {
      throw new Error('Unexpected source media.')
    }
    return part
  }).finally(() => transfers.delete(key))
  transfers.set(key, result)
  return result
}
