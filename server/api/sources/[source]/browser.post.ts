import { z } from 'zod'
import { manageSession } from '../../../services/browser'

const sessionInput = z.object({
  action: z.enum(['open','close','status']).default('open'),
  signIn:z.literal(true).optional(),
  selection:z.string().regex(/^[a-f0-9]{32}$/).optional(),
  mediaToken:z.string().uuid().optional(),
  acceptImage:z.literal(true).optional(),
  viewport:z.object({width:z.number().int().min(320).max(960),height:z.number().int().min(160).max(1080)}).strict().optional()
}).strict()
export default defineEventHandler(async event => {
  const input = sessionInput.safeParse((await readBody(event)) ?? {})
  if (!input.success || (input.data.action==='status' && !input.data.selection))
    throw createError({ statusCode:400, statusMessage:'Invalid session action.' })
  setHeader(event,'cache-control','private, no-store')
  return manageSession(event, getRouterParam(event,'source')!, input.data.action, input.data.mediaToken, input.data.viewport, input.data.acceptImage, input.data.selection, input.data.signIn)
})
