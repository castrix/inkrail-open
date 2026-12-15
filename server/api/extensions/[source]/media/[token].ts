import { requireOwner } from '~/server/utils/auth'
import { serveForumMedia } from '~/server/services/forum-media'

export default defineEventHandler(event => {
  requireOwner(event)
  return serveForumMedia(event, getRouterParam(event, 'source')!, getRouterParam(event, 'token')!)
})
