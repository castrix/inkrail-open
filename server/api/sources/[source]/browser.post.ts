import { z } from 'zod'
import { manageSession } from '../../../services/browser'

export default defineEventHandler(async event => {
  const input = z.object({ action: z.enum(['open','close']).default('open') }).strict().safeParse((await readBody(event)) ?? {})
  if (!input.success) throw createError({ statusCode:400, statusMessage:'Invalid session action.' })
  return manageSession(event, getRouterParam(event,'source')!, input.data.action)
})
