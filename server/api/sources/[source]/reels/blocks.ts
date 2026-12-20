import { reelBlockList, reelBlockLists, blockChange, reelSourceId, setReelBlock } from '~/server/services/reel-blocks'
import { reelManifest } from '~/server/services/reel-source'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const source = reelSourceId.safeParse(getRouterParam(event, 'source'))
  if (!source.success) throw createError({ statusCode: 400, statusMessage: 'Invalid source.' })
  if (event.method === 'GET') {
    const kind = getQuery(event).kind
    return kind === 'all' ? reelBlockLists(source.data) : reelBlockList(source.data, kind === 'tags' ? 'tags' : 'users')
  }
  if (event.method !== 'POST') throw createError({ statusCode: 405, statusMessage: 'Use GET or POST.' })
  await reelManifest(source.data)
  const input = blockChange.safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode: 400, statusMessage: 'Enter a valid username or tag.' })
  return setReelBlock(source.data, input.data)
})
