import { z } from 'zod'
import { baiduLogin } from '~/server/services/baidu-login'
import { cloudSettings } from '~/server/services/cloud-settings'
import { directCloudHost } from '~/server/utils/cloud-host'

const request = z.discriminatedUnion('action', [
  z.object({ action:z.literal('status') }).strict(),
  z.object({ action:z.literal('start') }).strict(),
  z.object({ action:z.literal('poll'), id:z.string().uuid(), hasImage:z.boolean().optional() }).strict(),
  z.object({ action:z.literal('cancel'), id:z.string().uuid() }).strict()
])

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  if (!directCloudHost(event)) throw createError({ statusCode:403, statusMessage:'Sign in on the Inkrail host over localhost' })
  if (!getHeader(event,'content-type')?.startsWith('application/json') || Number(getHeader(event,'content-length')) > 1024) {
    throw createError({ statusCode:400, statusMessage:'Invalid sign-in request' })
  }
  const data = request.safeParse(await readBody(event).catch(() => null))
  if (!data.success) throw createError({ statusCode:400, statusMessage:'Invalid sign-in request' })
  const input = data.data
  if (input.action === 'poll' || input.action === 'cancel') {
    return baiduLogin(input.action,input.id,input.action === 'poll' && input.hasImage)
  }
  const state = await cloudSettings()
  if (state.mount || state.running || !state.paused || state.setup.baidu || state.setup.importing) {
    throw createError({ statusCode:409, statusMessage:'Baidu is already in use on this PC' })
  }
  return baiduLogin(input.action)
})
