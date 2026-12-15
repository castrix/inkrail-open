import { playbackGrant } from '~/server/services/forum-playback'
import { serveForumMedia } from '~/server/services/forum-media'

export default defineEventHandler(event => {
  setHeader(event,'cache-control','private, no-store')
  setHeader(event,'referrer-policy','no-referrer')
  const grant = playbackGrant(event,getRouterParam(event,'ticket')!)
  if (!grant) {setResponseStatus(event,404); return ''}
  return serveForumMedia(event,grant.source,grant.token,true)
})
