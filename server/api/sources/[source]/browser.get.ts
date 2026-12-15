import { manageSession } from '../../../services/browser'

export default defineEventHandler(event => {
  setHeader(event, 'cache-control', 'private, no-store')
  if (getQuery(event).target!==undefined) throw createError({statusCode:400,statusMessage:'Unknown browser target.'})
  return manageSession(event, getRouterParam(event,'source')!, 'status')
})
