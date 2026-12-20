import { createError, defineEventHandler, getQuery, setHeader } from 'h3'
import { z } from 'zod'
import { requireOwner } from '../../../../utils/auth'
import { r2Client } from '../../../../services/r2-client'
import { r2BinReader } from '../../../../services/r2-delete-queue'
export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  const selection=z.object({id:z.string().regex(/^[\w-]{1,1500}$/),offset:z.coerce.number().int().min(0).max(120000).default(0)}).safeParse(getQuery(event))
  if(!selection.success) throw createError({statusCode:400,statusMessage:'Invalid Cloud Bin item'})
  const r2=await r2Client()
  const result=await r2BinReader(r2,selection.data.id,selection.data.offset)
  if(!result) throw createError({statusCode:404,statusMessage:'This file is no longer in Cloud Bin'})
  return result
})
