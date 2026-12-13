import { z } from 'zod'
import { saveLibrary } from '~/server/services/library-lifecycle'

const schema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  isPrivate: z.boolean().optional()
}).refine(data => data.name !== undefined || data.isPrivate !== undefined)

export default defineEventHandler(async event => {
  return saveLibrary(getRouterParam(event, 'id')!, await readValidatedBody(event, schema.parse))
})
