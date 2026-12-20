import { z } from 'zod'
import { reelSourceId } from '~/server/services/reel-source'
import { reelDownloadStates } from '~/server/services/reel-library'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const ids = z.array(z.string().min(1).max(128)).min(1).max(80).parse(String(getQuery(event).ids || '').split(','))
  return reelDownloadStates(reelSourceId.parse(getRouterParam(event, 'source')), ids)
})
