import { createError, defineEventHandler, getQuery, setHeader } from 'h3'
import { z } from 'zod'
import { requireOwner } from '../../../../utils/auth'
import { r2Client, r2Configured } from '../../../../services/r2-client'
import { r2BinCatalog } from '../../../../services/r2-bin-catalog'
import { cloudSorts } from '../../../../../shared/utils/cloud-bin'
export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  const q = z.object({
    offset: z.coerce.number().int().min(0).max(120000).default(0),
    limit: z.coerce.number().int().min(0).max(60).default(24),
    q: z.string().trim().max(160).default(''),
    sort: z.enum(cloudSorts).default('soonest')
  }).safeParse(getQuery(event))
  if(!q.success) throw createError({statusCode:400,statusMessage:'Invalid Cloud Bin page'})
  if (!r2Configured()) throw createError({ statusCode: 412, statusMessage: 'Set up Cloudflare R2 to use Cloud Bin' })
  const r2=await r2Client()
  return r2BinCatalog(r2,q.data.offset,q.data.limit,q.data.q,q.data.sort)
})
