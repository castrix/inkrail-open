import { z } from 'zod'
import { clipId, reelSourceId } from '~/server/services/reel-source'
import { saveReel } from '~/server/services/reel-library'

export default defineEventHandler(async event => {
  const source = reelSourceId.parse(getRouterParam(event, 'source'))
  const input = z.object({ id: clipId, download: z.boolean(), libraryId: z.string().min(1).max(128).optional() }).strict()
    .safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode: 400, statusMessage: 'Select a clip and library.' })
  return saveReel(source, input.data.id, input.data.download, input.data.libraryId)
})
