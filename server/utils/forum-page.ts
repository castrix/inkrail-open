import { z } from 'zod'
import { forumFormats, forumProviders, type ForumMedia, type ForumPart, type ThreadPage } from '../../shared/utils/forum'

export const forumId = z.string().regex(/^[1-9]\d{0,18}$/)
const positive = z.number().int().positive()
const pageNumber = positive.max(100000)
export const threadTarget = { id: forumId, page: z.union([pageNumber,z.literal('unread'),z.literal('latest')]), post: forumId.optional() }
const token = z.string().uuid()
const stamp = positive.max(9999999999).optional()
const label = z.string().max(500).optional()
const href = z.string().max(4096).refine(raw => {
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && !url.port && !url.username && !url.password
      && /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(url.hostname) && !/\.(?:localhost|local|lan|internal|home|arpa)$/i.test(url.hostname)
  } catch { return false }
})
const file = {fileId:z.string().regex(/^[a-f0-9]{64}$/).optional(),bytes:z.number().int().positive().safe().optional()}
const part: z.ZodType<ForumPart> = z.lazy(() => z.discriminatedUnion('kind', [
  z.object({ kind:z.literal('text'), text:z.string().max(100000) }),
  z.object({ kind:z.literal('thread'), text:z.string().max(500), ...threadTarget }),
  z.object({ kind:z.literal('link'), href, text:z.string().max(500) }),
  z.object({ kind:z.literal('share'), token, href, poster:token.optional(), label, service:z.string().max(48).optional(), ...file }),
  z.object({ kind:z.literal('archive'), token, href:href.optional(), label:z.string().max(500), ...file }),
  z.object({ kind:z.enum(['image','video','audio']), token, full:token.optional(), poster:token.optional(), label, href:href.optional(), ...file }),
  z.object({ kind:z.literal('embed'), provider:z.enum(forumProviders), key:z.string().regex(/^[a-zA-Z0-9_-]{2,96}$/), label, href:href.optional(), player:href.optional(),
    variant:z.enum(['channel','vod']).optional(), start:positive.max(604799).optional(), poster:token.optional(), token:token.optional(), ...file }),
  z.object({ kind:z.literal('element'), format:z.enum(forumFormats), children:z.array(part), label,
    post:forumId.optional(), color:z.string().regex(/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i).optional(),
    align:z.enum(['left','right','center','justify']).optional(), size:z.enum(['small','large','larger']).optional() })
]))
export function readForumPreview(data:unknown) {
  if (!Array.isArray(data) || data.length > 48 || data.some(p=>!['image','audio','video','embed','archive','share'].includes(p?.kind))) return
  const result=z.array(part).safeParse(data)
  if (result.success) return result.data as ForumMedia[]
}
const thread: z.ZodType<ThreadPage> = z.object({
  id:forumId, path:z.string().max(660).regex(/^\/threads\/[^/\\?#\s]+\/$/), title:z.string().min(1).max(400),
  forum:z.string().max(120).optional(), prefix:z.string().max(70).optional(), page:pageNumber, pages:pageNumber, focus:forumId.optional(),
  poll:z.object({ title:z.string().max(280), options:z.array(z.object({ text:z.string().max(180), votes:z.string().max(60).optional() })).max(30) }).optional(),
  posts:z.array(z.object({
    id:forumId, number:positive.optional(), author:z.string().min(1).max(100), avatar:token.optional(),
    role:z.string().max(70).optional(), createdAt:stamp, editedAt:stamp, unread:z.boolean().optional(),
    reactions:z.string().max(200).optional(), parts:z.array(part)
  })).min(1).max(100)
})

// A maliciously deep tree must be rejected before recursive schema validation.
export function readForumPage(value: unknown, expected: string) {
  let remaining = 20000
  function bounded(items: any, depth: number): boolean {
    if (!Array.isArray(items) || depth > 28 || (remaining -= items.length) < 0) return false
    return items.every(item => item?.kind !== 'element' || bounded(item.children, depth + 1))
  }
  const candidate = value as Partial<ThreadPage> | undefined
  if (!candidate || candidate.id !== expected || !Array.isArray(candidate.posts) || candidate.posts.length > 100 ||
    !candidate.posts.every(p => bounded(p?.parts, 0))) return
  const result = thread.safeParse(candidate)
  if (result.success && result.data.page <= result.data.pages && !/%(?:2f|5c)/i.test(result.data.path)
    && new RegExp('(?:/|\\.)' + expected + '/$').test(result.data.path)) return result.data
}
