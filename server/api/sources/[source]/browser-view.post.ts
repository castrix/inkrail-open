import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { browserPermissions } from '../../../services/browser'
import { extensionManager } from '../../../services/extensions'
import { ownerSessionBinding, requireOwner } from '../../../utils/auth'

const secret = randomBytes(32)
const view = z.string().regex(/^[a-f0-9-]{36}\.[\w-]{43}$/)
const frame = z.string().uuid()
const unit = z.number().min(0).max(1)
const step = z.number().min(-1.5).max(1.5)
const point = { view, frame, x: unit, y: unit }
const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), width: z.number().int().min(320).max(960), height: z.number().int().min(160).max(1080) }).strict(),
  z.object({ action: z.literal('frame'), view, frame: frame.optional() }).strict(),
  z.object({ action: z.literal('tap'), ...point }).strict(),
  z.object({ action: z.literal('scroll'), ...point, dx: step, dy: step }).strict(),
  z.object({ action: z.literal('end'), view }).strict()
])

export default defineEventHandler(async event => {
  setHeaders(event, {
    'cache-control': 'private, no-store, max-age=0',
    'cross-origin-resource-policy': 'same-origin',
    'x-content-type-options': 'nosniff'
  })
  requireOwner(event)
  const site = getHeader(event, 'sec-fetch-site')
  if (getHeader(event, 'origin') !== getRequestURL(event).origin || (site && site !== 'same-origin') ||
      getHeader(event, 'x-inkrail-view') !== '1' || !/^application\/json(?:;|$)/i.test(getHeader(event, 'content-type') || '') ||
      !(await browserPermissions(event)).canControl) {
    throw createError({ statusCode: 403, statusMessage: 'Browser control is unavailable.' })
  }
  const source = getRouterParam(event, 'source')!
  const input = requestSchema.safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode: 400, statusMessage: 'Invalid view action.' })
  const params = input.data
  // Bind the short-lived runner lease to this owner session and source.
  // No image, URL, session cookie or page handle goes into server storage.
  const bind = (id: string) => id + '.' + createHmac('sha256', secret)
    .update(JSON.stringify([source, id, ownerSessionBinding(event)])).digest('base64url')
  if (params.action !== 'start') {
    const id = params.view.slice(0, 36)
    if (bind(id) !== params.view) throw createError({ statusCode: 410, statusMessage: 'View expired.' })
    params.view = id
  }
  let result
  try {
    result = await extensionManager().verificationView(source, params)
  } catch (error: any) {
    if (error.code === 'VIEW_BUSY') throw createError({ statusCode: 429, statusMessage: 'View busy.' })
    if (error.code === 'VIEW_CHANGED') throw createError({ statusCode: 409, statusMessage: 'Page changed.' })
    if (error.code === 'VIEW_ENDED' || error.code === 'SOURCE_UNAVAILABLE') {
      throw createError({ statusCode: 410, statusMessage: 'Verification view ended.' })
    }
    throw createError({ statusCode: 502, statusMessage: 'Could not reach the verification tab.' })
  }
  if (params.action === 'start' && frame.safeParse(result?.view).success) return { view: bind(result.view) }
  if (params.action === 'frame') {
    if (result?.same === true) return sendNoContent(event)
    if (frame.safeParse(result?.frame).success && typeof result?.jpeg === 'string' && result.jpeg.length <= 1_398_104) {
      const image = Buffer.from(result.jpeg, 'base64')
      if (image[0] === 0xff && image[1] === 0xd8) {
        setHeader(event, 'content-type', 'image/jpeg')
        setHeader(event, 'x-inkrail-frame', result.frame)
        return image
      }
    }
  } else if (result?.ok === true) return sendNoContent(event)
  throw createError({ statusCode: 502, statusMessage: 'Invalid view response.' })
})
