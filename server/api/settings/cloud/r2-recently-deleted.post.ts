import { createError, defineEventHandler, getHeader, readBody, setHeader } from 'h3'
import { z } from 'zod'
import { requireOwner } from '../../../utils/auth'
import { r2Client } from '../../../services/r2-client'
import { keepRecentlyDeletedR2, requireBinCopy } from '../../../services/r2-delete-queue'
export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  if(getHeader(event,'content-type')?.split(';')[0]?.trim()!=='application/json') throw createError({statusCode:415,statusMessage:'Expected a file selection'})
  const parsed=z.object({id:z.string().regex(/^[\w-]{1,1500}$/),deleteAt:z.number().int().positive().optional()}).strict().safeParse(await readBody(event))
  if(!parsed.success) throw createError({statusCode:400,statusMessage:'Invalid file selection'})
  const target=await r2Client()
  if(!await requireBinCopy(target,parsed.data.id) || !await keepRecentlyDeletedR2(target.identity,parsed.data.id,parsed.data.deleteAt))
    throw createError({statusCode:409,statusMessage:'The deletion is already due or this item is no longer queued. Refresh the list.'})
  return {kept:true}
})
