import { z } from 'zod'
import { imageAccessReasons, forumStatuses, type ForumResponse } from '~/shared/utils/forum'
import { requireOwner } from '~/server/utils/auth'
import { invokeSource, sourceManifest } from '~/server/services/extensions'
import { browserPermissions, recordForumSession } from '~/server/services/browser'
import { forumId, readForumPage, readForumPreview, threadTarget } from '~/server/utils/forum-page'
import { clearPlayback } from '~/server/services/forum-playback'
import { forgetThreadMedia, offerPreviewMedia, offerThreadMedia, threadCollection } from '~/server/services/forum-collection'

const cursor = z.string().uuid().optional()
const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('watched'), cursor }).strict(),
  z.object({ action: z.literal('thread'), ...threadTarget }).strict(),
  z.object({ action:z.literal('preview'), token:z.string().uuid() }).strict(),
  z.object({ action: z.literal('search'), query: z.string().trim().min(1).max(160), titlesOnly: z.boolean(), cursor }).strict(),
  z.object({ action: z.literal('connect'), username: z.string().trim().min(1).max(254), password: z.string().min(1).max(512) }).strict(),
  z.object({ action: z.literal('disconnect') }).strict(),
  z.object({ action: z.literal('check') }).strict()
])
const row = z.object({
  id: forumId, thumbnail: cursor, post: forumId.optional(),
  path: z.string().max(660).regex(/^\/threads\/[^/\\?#\s]+\/(?:unread)?$/),
  title: z.string().min(1).max(280), forum: z.string().max(120).optional(), author: z.string().max(64).optional(),
  activity: z.number().int().positive().max(9999999999).optional(), replies: z.string().max(18).optional(),
  views: z.string().max(18).optional(), unread: z.boolean()
})
const output = z.object({ imageAccess:z.enum(imageAccessReasons).optional(), status: z.enum(forumStatuses), rows: z.array(row).max(200).optional(), next: cursor, thread:z.unknown().optional(), preview:z.unknown().optional() })

// Keep forum activity out of public book APIs, GET URLs, SSR payloads and search caches.
// /api/extensions requires an owner cookie even on an open home network.
export default defineEventHandler(async (event): Promise<ForumResponse> => {
  setHeader(event, 'cache-control', 'private, no-store')
  requireOwner(event)
  if (getHeader(event, 'content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw createError({ statusCode: 415, statusMessage: 'Expected JSON' })
  }
  const parsed = input.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid forum request' })
  const source = getRouterParam(event, 'source')!
  const manifest = await sourceManifest(source).catch(() => null)
  if (manifest?.mediaType !== 'FORUM' || !manifest.capabilities.includes('threads')) {
    throw createError({ statusCode: 404, statusMessage: 'Forum source unavailable' })
  }
  const action = parsed.data.action
  if (action === 'connect' || action === 'disconnect') {
    clearPlayback(source)
    forgetThreadMedia(source)
  }
  try {
    // Only this owner endpoint can authorize parking an idle sign-in view.
    // Never accept that permission as a field in the request body.
    const params = action === 'check' ? { action: 'watched' }
      : action === 'connect' && manifest.verificationView && (await browserPermissions(event)).canControl
        ? { ...parsed.data, allowLoginHandoff: true }
        : parsed.data
    const result = output.safeParse(await invokeSource(source, 'threads', params))
    if (!result.success) return { status: 'invalid_response' }
    if (result.data.status === 'signed_out' || result.data.status === 'verification') {
      clearPlayback(source)
      forgetThreadMedia(source)
    }
    if (result.data.status === 'ok' && ['check', 'connect', 'disconnect'].includes(action)) {
      await recordForumSession(manifest.id, action !== 'disconnect')
    }
    if (result.data.status !== 'ok') return {status:result.data.status}
    if (parsed.data.action === 'preview') {
      const preview = readForumPreview(result.data.preview)
      if (preview) offerPreviewMedia(source,parsed.data.token,preview)
      return preview ? {status:'ok',preview} : {status:'invalid_response'}
    }
    if (parsed.data.action === 'thread') {
      const thread = readForumPage(result.data.thread, parsed.data.id)
      if (!thread) return {status:'invalid_response'}
      offerThreadMedia(manifest,thread)
      return {status:'ok',thread,collection:await threadCollection(source,thread.id).catch(()=>undefined)}
    }
    if (action !== 'watched' && action !== 'search') return {status:'ok'}
    return result.data.rows ? {status:'ok', rows: result.data.rows, next: result.data.next} : { status: 'invalid_response' }
  } catch {
    // Source errors may contain private URLs or request details.
    return { status: 'unavailable' }
  }
})
