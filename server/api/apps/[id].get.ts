import { registeredApps } from '../../services/app-registry'
import { requireOwner } from '../../utils/auth'

export default defineEventHandler(async event=>{
  requireOwner(event)
  setHeader(event,'cache-control','private, no-store')
  const item=(await registeredApps()).find(row=>row.id===getRouterParam(event,'id'))
  if (!item) throw createError({statusCode:404,statusMessage:'App not found.'})
  return item
})
