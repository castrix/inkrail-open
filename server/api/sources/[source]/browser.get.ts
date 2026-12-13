import { manageSession } from '../../../services/browser'

export default defineEventHandler(event => {
  setHeader(event, 'cache-control', 'private, no-store')
  return manageSession(event, getRouterParam(event,'source')!, 'status')
})
