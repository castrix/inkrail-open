import { z } from 'zod'
import { libraryVisibility } from '~/server/services/library-visibility'
import { savedReels } from '~/server/services/reel-library'

export default defineEventHandler(async event => {
  const query = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1),
    downloaded: z.enum(['0', '1']).default('0'), before: z.coerce.number().int().positive().max(2147483647).optional() }).parse(getQuery(event))
  return savedReels(getRouterParam(event, 'slug')!, query.page, query.downloaded === '1', libraryVisibility(event).adult, query.before)
})
