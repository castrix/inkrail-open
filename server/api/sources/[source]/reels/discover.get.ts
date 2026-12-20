import { discoveryQuery, discoverReels, reelSourceId } from '~/server/services/reel-source'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const query = discoveryQuery.safeParse(getQuery(event))
  if (!query.success) throw createError({ statusCode: 400, statusMessage: 'Check the discovery filters.' })
  return discoverReels(reelSourceId.parse(getRouterParam(event, 'source')), query.data)
})
