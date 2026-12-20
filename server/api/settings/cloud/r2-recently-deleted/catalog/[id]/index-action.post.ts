import { createError, defineEventHandler, getHeader, getRouterParam, readBody, setHeader } from 'h3'
import { z } from 'zod'
import { requireOwner } from '../../../../../../utils/auth'
import { r2Client } from '../../../../../../services/r2-client'
import { r2BinIndexAction } from '../../../../../../services/r2-bin-catalog'
import { startR2Deletes } from '../../../../../../services/r2-deletes'
export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  const origin=getHeader(event,'origin')
  if(getHeader(event,'sec-fetch-site')==='cross-site' || (origin && (!URL.canParse(origin) || new URL(origin).host!==getHeader(event,'host'))))
    throw createError({statusCode:403,statusMessage:'Cross-origin request rejected'})
  if(getHeader(event,'content-type')?.split(';')[0]?.trim()!=='application/json')
    throw createError({statusCode:415,statusMessage:'Expected an index selection'})
  const id=z.string().regex(/^[\w-]{1,1500}$/).safeParse(getRouterParam(event,'id'))
  const parsed=z.object({revision:z.string().regex(/^[a-f0-9]{64}$/),action:z.enum(['keep','purge']).default('purge')}).strict().safeParse(await readBody(event))
  if(!id.success||!parsed.success)throw createError({statusCode:400,statusMessage:'Invalid index selection'})
  const r2=await r2Client()
  if(!await r2BinIndexAction(r2,id.data,parsed.data.revision,parsed.data.action))
    throw createError({statusCode:409,statusMessage:'This index changed or already contains due deletions. Reload before retrying'})
  if (parsed.data.action === 'keep') return { kept: true }
  if(process.env.INKRAIL_DISABLE_BACKGROUND_JOBS!=='true')void startR2Deletes()
  return {queued:true}
})
