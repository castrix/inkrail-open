import { onlineFeed, feedQuery, reelSourceId } from '~/server/services/reel-source'
import { withReelLibrary } from '~/server/services/reel-library'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const source = reelSourceId.parse(getRouterParam(event, 'source'))
  const query = feedQuery.safeParse(getQuery(event))
  if (!query.success) throw createError({ statusCode: 400, statusMessage: 'Check the search and sort options.' })
  const feed = await onlineFeed(source, query.data)
  return { ...feed, clips: await withReelLibrary(source, feed.clips) }
})
