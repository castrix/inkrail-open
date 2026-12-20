import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { z } from 'zod'
import { dataRoot, writeAtomic } from './storage'
import { reelTagKey } from '../../shared/utils/reels'

export const reelSourceId = z.string().regex(/^[a-z][a-z0-9.-]{0,79}$/)
export const reelUsername = z.string().regex(/^(?!\.{1,2}$)[a-z0-9._-]{1,100}$/i)
const reelTag = z.string().trim().min(1).max(120).regex(/^[^,\p{Cc}]+$/u).refine(tag => !!reelTagKey(tag))
export const blockChange = z.union([z.object({
  username: z.string().trim().transform(name => name.replace(/^@/, '')).pipe(reelUsername),
  blocked: z.boolean()
}).strict(), z.object({
  tag: z.string().trim().transform(tag => tag.replace(/^#/, '')).pipe(reelTag),
  blocked: z.boolean()
}).strict()])

// Blocks are Inkrail preferences. They outlive source updates and never alter stored clips.
type List = 'users' | 'tags'
const location = (source: string, list: List) => resolve(dataRoot(), 'settings', 'reels', list === 'tags' ? 'tags' : '.', 'blocked-' + reelSourceId.parse(source) + '.json')
const stored = { users: z.array(reelUsername), tags: z.array(reelTag) }
const writes = new Map<string, Promise<string[]>>()

export async function reelBlockList(source: string, list: List) {
  try {
    return stored[list].parse(JSON.parse(await readFile(location(source, list), 'utf8')))
  } catch (error: any) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}
export async function reelBlockLists(source: string) {
  const [users, tags] = await Promise.all([reelBlockList(source, 'users'), reelBlockList(source, 'tags')])
  return { users, tags }
}
export async function reelBlockSet(source: string) {
  const { users, tags } = await reelBlockLists(source)
  const userKeys = new Set(users.map(name => name.toLowerCase()))
  const tagKeys = new Set(tags.map(reelTagKey))
  return {
    user: (name: string) => userKeys.has(name.toLowerCase()),
    tag: (label: string) => tagKeys.size > 0 && tagKeys.has(reelTagKey(label))
  }
}

export async function setReelBlock(source: string, change: z.infer<typeof blockChange>) {
  // Serialize read-modify-write so two devices can block different users at the same time.
  const list = 'tag' in change ? 'tags' : 'users'
  const entry = 'tag' in change ? change.tag : change.username
  const normalize = list === 'tags' ? reelTagKey : (value: string) => value.toLowerCase()
  const file = location(source, list)
  const prior = writes.get(file)
  const update = (async () => {
    await prior?.catch(() => {})
    const values = await reelBlockList(source, list)
    const key = normalize(entry)
    const index = values.findIndex(name => normalize(name) === key)
    if (change.blocked === (index >= 0)) return values
    if (change.blocked) values.unshift(entry)
    else values.splice(index, 1)
    await writeAtomic(file, JSON.stringify(stored[list].parse(values)) + '\n')
    return values
  })()
  writes.set(file, update)
  try { return await update }
  finally { if (writes.get(file) === update) writes.delete(file) }
}

// Older reel extensions expose the handle as their @username title in global search.
export async function visibleReelResults<T extends { results?: any[] }>(source: string, response: T) {
  const blocked = await reelBlockSet(source)
  if (!Array.isArray(response.results)) return response
  return { ...response, results: response.results.filter(item => {
    const name = item.username || item.titleOriginal
    if (typeof name === 'string' && blocked.user(name.trim().replace(/^@/, ''))) return false
    return !Array.isArray(item.tags) || !item.tags.some((tag: unknown) => typeof tag === 'string' && blocked.tag(tag))
  }) }
}
