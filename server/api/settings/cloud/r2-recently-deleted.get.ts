import { createError, defineEventHandler, getQuery, setHeader } from 'h3'
import { z } from 'zod'
import { requireOwner } from '../../../utils/auth'
import { r2Client } from '../../../services/r2-client'
import { recentlyDeletedR2 } from '../../../services/r2-delete-queue'
export default defineEventHandler(async event => {
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  const offset=z.coerce.number().int().nonnegative().max(1_000_000).safeParse(getQuery(event).offset ?? 0)
  if(!offset.success) throw createError({statusCode:400,statusMessage:'Invalid page'})
  const target=await r2Client()
  return recentlyDeletedR2(target,offset.data)
})
