export const reelModes = ['explore', 'search', 'tags', 'creator', 'niche', 'clip'] as const
export const reelOrders = ['trending', 'latest', 'score', 'top', 'top7', 'top28', 'oldest', 'new', 'hot'] as const
export type ReelMode = typeof reelModes[number]
export type ReelOrder = typeof reelOrders[number]
export type ReelTarget = { mode: ReelMode; q: string; order: ReelOrder; tags?: string }
export const reelOrderLabels: Record<ReelOrder, string> = {
  trending: 'Trending', latest: 'Latest', score: 'Best match', top: 'All time',
  top7: 'Top this week', top28: 'Top 28 days', oldest: 'Oldest', new: 'Latest', hot: 'Hot'
}
export function reelSorts(mode: ReelMode): ReelOrder[] {
  if (mode === 'niche') return ['new', 'hot', 'top']
  if (mode === 'creator') return ['latest', 'oldest', 'top', 'trending']
  if (mode === 'clip') return []
  return ['trending', 'latest', 'top7', 'top28', 'top', ...(mode === 'explore' ? [] : ['score' as const])]
}
export function reelTarget(mode: ReelMode = 'explore', q = '', order?: string): ReelTarget {
  q = q.trim()
  if (!q) mode = 'explore'
  const orders = reelSorts(mode)
  const compatible = mode === 'niche' && order === 'latest' ? 'new' : mode !== 'niche' && order === 'new' ? 'latest' : order
  return { mode, q: mode === 'explore' ? '' : q, order: orders.find(key => key === compatible) ?? orders[0] ?? 'trending' }
}
export function reelSearch(input: string, order?: string) {
  const text = input.trim()
  if (text.startsWith('@')) return reelTarget('creator', text.slice(1), order)
  if (text.startsWith('#')) return reelTarget('tags', text.slice(1).replace(/\s*#\s*/g, ','), order)
  return reelTarget('search', text, order)
}
export function reelTagKey(tag: string) {
  return tag.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}
export function reelTags(target: ReelTarget) {
  return (target.mode === 'tags' ? target.q : target.tags || '').split(',').map(tag => tag.trim()).filter(Boolean)
}
// Tag-only searches use the source's intersection endpoint. With a text query,
// creator or niche, keep that feed and narrow it by the returned clip metadata.
export function withReelTags(target: ReelTarget, tags: string[]): ReelTarget {
  const unique = new Map<string, string>()
  for (const value of tags) {
    const label = value.trim().replace(/^#/, '')
    const key = reelTagKey(label)
    if (!key || unique.has(key) || label.length > 120 || label.includes(',')) continue
    if (unique.size >= 10 || [...unique.values(), label].join(',').length > 300) break
    unique.set(key, label)
  }
  const list = [...unique.values()].join(',')
  if (target.mode === 'explore' || target.mode === 'tags' || target.mode === 'clip') {
    return reelTarget('tags', list, target.order)
  }
  const { mode, q, order } = target
  return { mode, q, order, ...(list && { tags: list }) }
}
export function reelTagTarget(target: ReelTarget, tag: string, toggle = false) {
  const tags = reelTags(target)
  const others = tags.filter(value => reelTagKey(value) !== reelTagKey(tag))
  if (others.length === tags.length) return withReelTags(target, [...tags, tag])
  return toggle ? withReelTags(target, others) : target
}
export function reelFilterQuery({ audio, duration, orientation, verified }: ReelFilters) {
  return {
    ...(audio !== 'all' && { audio }), ...(duration !== 'all' && { duration }),
    ...(orientation !== 'all' && { orientation }), ...(verified && { verified: '1' })
  }
}
export function reelLink(source: string, target: ReelTarget = reelTarget(), grid = false, filters?: ReelFilters) {
  const { mode, q, order } = target
  return { path: '/sources/' + encodeURIComponent(source) + (grid ? '/explore' : '/reels'), query: {
    ...(mode === 'explore' ? {} : { mode, q }), ...(order === reelTarget(mode, q).order ? {} : { order }),
    ...(target.tags && { tags: target.tags }), ...(filters && reelFilterQuery(filters))
  } }
}

export interface ReelClip {
  id: string
  username: string
  displayName: string
  bio: string
  creatorUrl: string
  url: string
  description: string
  tags: string[]
  verified: boolean
  createdAt: number
  likes: number
  views: number
  width: number
  height: number
  duration: number
  hasAudio: boolean
  hasHD: boolean
  hasPoster: boolean
}
export type ReelShelf = { id: string; name: string }
export type ReelState = {
  slug?: string
  shelf?: ReelShelf
  saved?: boolean
  downloaded?: boolean
  pageId?: string
  job?: 'queued' | 'failed' | 'paused'
}
export type ReelEntry = ReelClip & { local: ReelState }
export type ReelAction = 'download' | 'delete-downloads' | 'remove'
export function reelDownloadLabel(clip: ReelEntry) {
  if (clip.local.downloaded) return 'Delete download'
  if (clip.local.job === 'queued') return 'Downloading clip'
  if (clip.local.job === 'paused') return 'Resume download'
  return clip.local.job ? 'Retry download' : 'Download clip'
}
export type ReelFeed = {
  clips: ReelEntry[]
  page: number
  hasNext: boolean
  related: string[]
}
export type ReelTopic = { key: string; label: string; count: number; verified?: boolean }
export type ReelDiscovery = 'tags' | 'creators' | 'niches'
export type ReelSuggestions = { items: ReelTopic[]; hasNext: boolean }
export type ReelRequest =
  | ({ action: 'feed'; page: number } & ReelTarget)
  | { action: 'discover'; kind: ReelDiscovery; q: string; page: number }
  | { action: 'clip'; id: string }
  | { action: 'poster'; id: string; thumbnail?: boolean }
  | { action: 'media'; id: string; quality: 'sd' | 'hd'; start: number; end: number }

export type ReelFilters = {
  audio: 'all' | 'sound' | 'silent'
  orientation: 'all' | 'portrait' | 'landscape' | 'square'
  duration: 'all' | 'short' | 'medium' | 'long'
  verified: boolean
}
export const defaultReelFilters: ReelFilters = { audio: 'all', orientation: 'all', duration: 'all', verified: false }
export function matchesReel(clip: ReelClip, filters: ReelFilters) {
  if (filters.verified && !clip.verified) return false
  if (filters.audio !== 'all' && (filters.audio === 'sound') !== clip.hasAudio) return false
  if (filters.duration !== 'all') {
    if (!clip.duration || (clip.duration < 15 ? 'short' : clip.duration <= 30 ? 'medium' : 'long') !== filters.duration) return false
  }
  if (filters.orientation === 'all') return true
  const { width, height } = clip
  return width > 0 && height > 0 && (width === height ? 'square' : width > height ? 'landscape' : 'portrait') === filters.orientation
}
export function reelTime(seconds: number) {
  const n = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0')
}
