import { z } from 'zod'
import { runApp } from '../../../services/apps'
import { requireOwner } from '../../../utils/auth'

export default defineEventHandler(async event=>{
  requireOwner(event)
  const input=z.object({action:z.enum(['start','restart'])}).strict().safeParse(await readBody(event))
  if (!input.success) throw createError({statusCode:400,statusMessage:'Choose Start or Restart.'})
  return runApp(getRouterParam(event,'id') || '',input.data.action)
})
