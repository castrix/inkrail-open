import { z } from 'zod'
import { libraryVisibility } from '~/server/services/library-visibility'
import { manageReels } from '~/server/services/reel-library'

const selection = z.object({
  action: z.enum(['download', 'delete-downloads', 'remove']),
  pageIds: z.array(z.string().min(1).max(128)).min(1).max(200)
}).strict()

export default defineEventHandler(async event => {
  const input = selection.safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode: 400, statusMessage: 'Choose up to 200 clips in this collection.' })
  return manageReels(getRouterParam(event, 'slug')!, [...new Set(input.data.pageIds)], input.data.action, libraryVisibility(event).adult)
})
