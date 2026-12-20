import { z } from 'zod'
import { clipId, reelSourceId, reelManifest, reelTransfer } from '~/server/services/reel-source'
import { serveSourceMedia } from '~/server/services/forum-media'

export default defineEventHandler(async event => {
  const params = z.object({ source: reelSourceId, id: clipId }).safeParse(getRouterParams(event))
  const quality = z.enum(['thumbnail', 'poster', 'sd', 'hd']).default('hd').safeParse(getQuery(event).quality)
  if (!params.success || !quality.success) throw createError({ statusCode: 400, statusMessage: 'Invalid clip.' })
  const { source, id } = params.data
  await reelManifest(source)
  return serveSourceMedia(event, (start, end) => reelTransfer(source, id, quality.data, start, end), quality.data === 'sd' || quality.data === 'hd')
})
