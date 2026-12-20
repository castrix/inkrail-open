import { createError, defineEventHandler, getHeader, readBody, setHeader } from 'h3'
import { z } from 'zod'
import { requireOwner } from '../../../../utils/auth'
import { r2Client } from '../../../../services/r2-client'
import { expediteR2BinDelete, requireBinCopy } from '../../../../services/r2-delete-queue'
import { startR2Deletes } from '../../../../services/r2-deletes'
export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  if(getHeader(event,'content-type')?.split(';')[0]?.trim()!=='application/json') throw createError({statusCode:415,statusMessage:'Expected a file selection'})
  const parsed=z.object({id:z.string().regex(/^[\w-]{1,1500}$/),deleteAt:z.number().int().positive().optional()}).strict().safeParse(await readBody(event))
  if(!parsed.success) throw createError({statusCode:400,statusMessage:'Invalid file selection'})
  const r2=await r2Client()
  if(!await requireBinCopy(r2,parsed.data.id) || !await expediteR2BinDelete(r2.identity,parsed.data.id,parsed.data.deleteAt))
    throw createError({statusCode:409,statusMessage:'This deletion is already due or no longer queued'})
  if(process.env.INKRAIL_DISABLE_BACKGROUND_JOBS!=='true') void startR2Deletes()
  return {queued:true}
})
