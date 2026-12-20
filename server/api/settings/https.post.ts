import { z } from 'zod'
import { ipHttps } from '../../services/ip-https'
import { requireOwner } from '../../utils/auth'

const input = z.object({
  action: z.literal('enable'),
  replace: z.string().regex(/^(?:[A-F\d]{2}:){31}[A-F\d]{2}$/).optional()
}).strict()

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  requireOwner(event)
  const origin = getHeader(event, 'origin')
  const site = getHeader(event, 'sec-fetch-site')
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== getHeader(event, 'host') ||
      (site && site !== 'same-origin') || getHeader(event, 'x-inkrail-https') !== '1' ||
      !/^application\/json(?:;|$)/i.test(getHeader(event, 'content-type') || '')) {
    throw createError({ statusCode: 403, statusMessage: 'Open HTTPS by IP in Inkrail settings.' })
  }
  const body = input.safeParse(await readBody(event))
  if (!body.success) throw createError({ statusCode: 400, statusMessage: 'Invalid setup request.' })
  const manager = ipHttps()
  if (!manager) throw createError({ statusCode: 503, statusMessage: 'HTTPS setup is unavailable.' })
  return { ...await manager.enable(body.data.replace), owner: true }
})
