import type { InjectionKey } from 'vue'
import type { ForumMedia, ForumPart, ForumTarget } from '~/shared/utils/forum'

export type Photo = Extract<ForumMedia, {kind:'image' | 'audio' | 'video'}>
export type ElementPart = Extract<ForumPart, {kind:'element'}>
export const forumReader: InjectionKey<{
  source: string
  open: (to: ForumTarget) => void
  quote: (id:string) => void
  photo: (image: Photo) => void
  previews: Map<string, ForumMedia[]>
  hidden: (part:ElementPart) => boolean
  toggle: (part:ElementPart) => void
}> = Symbol('forum-reader')
export const mediaPath = (source: string, token: string) => '/api/extensions/' + encodeURIComponent(source) + '/media/' + encodeURIComponent(token)

// Limit background downloads so HTTP/1.1 keeps connections for the next page
// and video seeking. Discard work from hidden spoilers and unmounted pages.
type Task = { signal: AbortSignal; start: () => Promise<void> }
const tasks: Task[] = []
let active = 0
function pump() {
  while (active < 3 && tasks.length) {
    const task = tasks.shift()!
    if (task.signal.aborted) continue
    active++
    void task.start().finally(() => { active--; pump() })
  }
}
export function loadPhoto(signal: AbortSignal, start: Task['start'], priority = false) {
  if (priority) tasks.unshift({signal,start})
  else tasks.push({signal,start})
  pump()
}

export function providerPage(media:Extract<ForumMedia,{kind:'embed'}>) {
  if (!/^[a-zA-Z0-9_-]{2,96}$/.test(media.key)) return
  if (media.provider==='YouTube') return 'https://www.youtube.com/watch?v='+media.key+(media.start?'&t='+media.start+'s':'')
  if (media.provider==='Twitch') {
    if (media.variant==='channel') return 'https://www.twitch.tv/'+media.key
    if (media.variant==='vod') return 'https://www.twitch.tv/videos/'+media.key+(media.start?'?t='+media.start+'s':'')
    return 'https://clips.twitch.tv/'+media.key
  }
  return media.href
}

export function groupedParts(parts: ForumPart[]) {
  const groups: (ForumPart | {kind:'gallery'; items:Photo[]})[] = []
  for (let i = 0; i < parts.length; i++) {
    const item = parts[i]!
    if (item.kind !== 'image') {
      groups.push(item)
      continue
    }
    const items = [item]
    for (let n = i + 1; n < parts.length; n++) {
      const next = parts[n]!
      if ((next.kind === 'text' && !next.text.trim()) || (next.kind === 'element' && next.format === 'br')) continue
      if (next.kind !== 'image') break
      items.push(next)
      i = n
    }
    groups.push(items.length === 1 ? item : {kind:'gallery',items})
  }
  return groups
}
