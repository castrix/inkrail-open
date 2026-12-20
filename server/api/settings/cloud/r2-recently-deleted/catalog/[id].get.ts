import { createError, defineEventHandler, getQuery, getRouterParam, setHeader } from 'h3'
import { z } from 'zod'
import { requireOwner } from '../../../../../utils/auth'
import { r2Client, r2Configured } from '../../../../../services/r2-client'
import { r2BinIndex } from '../../../../../services/r2-bin-catalog'
export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  const id=z.string().regex(/^[\w-]{1,1500}$/)
  const raw = getQuery(event) as Record<string, unknown>
  const q=z.object({id,offset:z.coerce.number().int().min(0).max(120000).default(0),chapter:id.optional(),gallery:z.literal('1').optional()}).safeParse({...raw,id:getRouterParam(event,'id')})
  if(!q.success) throw createError({statusCode:400,statusMessage:'Invalid Cloud Bin index'})
  if (!r2Configured()) throw createError({ statusCode: 412, statusMessage: 'Set up Cloudflare R2 to use Cloud Bin' })
  const r2=await r2Client()
  const data=await r2BinIndex(r2,q.data.id,q.data.offset,q.data.chapter,q.data.gallery==='1')
  if(!data) throw createError({statusCode:404,statusMessage:'This title is no longer in Cloud Bin'})
  return data
})
