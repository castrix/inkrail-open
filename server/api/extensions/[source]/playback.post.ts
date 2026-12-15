import { z } from 'zod'
import { requireOwner } from '~/server/utils/auth'
import { sourceManifest } from '~/server/services/extensions'
import { grantPlayback } from '~/server/services/forum-playback'
import { forumTransfer } from '~/server/services/forum-media'

export default defineEventHandler(async event => {
  setHeader(event,'cache-control','private, no-store')
  requireOwner(event)
  if (getHeader(event,'content-type')?.split(';')[0]?.trim() !== 'application/json') throw createError({statusCode:415})
  const input=z.object({token:z.string().uuid()}).strict().safeParse(await readBody(event))
  if (!input.success) throw createError({statusCode:400})
  const source=getRouterParam(event,'source')!
  const manifest=await sourceManifest(source).catch(()=>null)
  if (manifest?.mediaType !== 'FORUM' || !manifest.capabilities.includes('threads')) throw createError({statusCode:404})
  const sample=await forumTransfer(source,input.data.token,0,1)
  if (!sample || (sample.kind!=='video' && sample.kind!=='audio') || !sample.total || !sample.base64) throw createError({statusCode:404})
  return { ticket:grantPlayback(event,source,input.data.token) }
})
