import { z } from 'zod'
import { changeBrowserPermission } from '../../services/browser'

export default defineEventHandler(async event => {
  const input = z.object({ remoteEnabled:z.boolean() }).strict().safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode:400, statusMessage:'Choose whether to allow remote controls.' })
  return changeBrowserPermission(event, input.data.remoteEnabled)
})
