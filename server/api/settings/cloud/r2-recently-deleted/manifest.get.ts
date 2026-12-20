import { createError, defineEventHandler, getQuery, setHeader } from 'h3'
import { z } from 'zod'
import { requireOwner } from '../../../../utils/auth'
import { r2Client, r2Configured } from '../../../../services/r2-client'
import { r2BinManifest } from '../../../../services/r2-bin-catalog'

const key = z.string().regex(/^[\w-]{1,1500}$/).optional()
const selection = z.object({ titleId: key, chapter: key, id: key }).refine(q => q.titleId || q.id)

export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event, 'cache-control', 'private, no-store')
  const q = selection.safeParse(getQuery(event))
  if (!q.success) throw createError({ statusCode: 400, statusMessage: 'Invalid Cloud Bin selection' })
  if (!r2Configured()) throw createError({ statusCode: 412, statusMessage: 'Set up Cloudflare R2 to use Cloud Bin' })
  const r2 = await r2Client()
  const data = await r2BinManifest(r2, q.data)
  if (!data) throw createError({ statusCode: 404, statusMessage: 'This selection is no longer in Cloud Bin' })
  return data
})
