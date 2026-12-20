import { createError, defineEventHandler, getHeader, getRouterParam, readBody, setHeader } from 'h3'
import { z } from 'zod'
import { requireOwner } from '../../../../../../utils/auth'
import { r2Client } from '../../../../../../services/r2-client'
import { r2BinChapterAction } from '../../../../../../services/r2-bin-catalog'
import { startR2Deletes } from '../../../../../../services/r2-deletes'
export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  if(getHeader(event,'content-type')?.split(';')[0]?.trim()!=='application/json') throw createError({statusCode:415,statusMessage:'Expected a chapter selection'})
  const opaque=z.string().regex(/^[\w-]{1,1500}$/)
  const id=opaque.safeParse(getRouterParam(event,'id'))
  const parsed=z.object({chapter:opaque,revision:z.string().regex(/^[a-f0-9]{64}$/),action:z.enum(['keep','purge'])}).strict().safeParse(await readBody(event))
  if(!id.success||!parsed.success)throw createError({statusCode:400,statusMessage:'Invalid chapter selection'})
  const r2=await r2Client()
  const {chapter,revision,action}=parsed.data
  if(!await r2BinChapterAction(r2,id.data,chapter,revision,action))
    throw createError({statusCode:409,statusMessage:'The Cloud Bin chapter changed; reload before retrying'})
  if(action==='keep')return {kept:true}
  if(process.env.INKRAIL_DISABLE_BACKGROUND_JOBS!=='true')void startR2Deletes()
  return {queued:true}
})
