import { z } from 'zod'
import { requireOwner } from '~/server/utils/auth'
import { forumId } from '~/server/utils/forum-page'
import { queueThreadMedia, threadCollection } from '~/server/services/forum-collection'
import { sourceManifest } from '~/server/services/extensions'

const request=z.discriminatedUnion('action',[
  z.object({action:z.literal('status'),thread:forumId}).strict(),
  z.object({action:z.literal('save'),thread:forumId,refs:z.array(z.string().uuid()).min(1).max(100)}).strict()
])
export default defineEventHandler(async event=>{
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  const source=getRouterParam(event,'source')!
  const body=request.safeParse(await readBody(event))
  if(!body.success || getHeader(event,'content-type')?.split(';')[0]?.trim()!=='application/json')
    throw createError({statusCode:400,statusMessage:'Invalid selection'})
  const manifest=await sourceManifest(source).catch(()=>null)
  if(manifest?.mediaType!=='FORUM' || !manifest.capabilities.includes('threads'))
    throw createError({statusCode:404,statusMessage:'Forum unavailable'})
  const data=body.data
  let added=0
  if(data.action==='save'){
    try {added=await queueThreadMedia(source,data.thread,data.refs)}
    catch(error) {
      if(error instanceof Error && error.message==='Refresh the thread and try again.')
        throw createError({statusCode:409,statusMessage:error.message})
      throw createError({statusCode:503,statusMessage:'Archive queue unavailable'})
    }
  }
  return {added,collection:await threadCollection(source,data.thread)}
})
