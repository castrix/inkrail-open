import { z } from 'zod'
import { deleteLibrary } from '~/server/services/library-lifecycle'

const expected = { expectedName: z.string().min(1), expectedPrivate: z.boolean() }
const expectedCount = z.number().int().positive()
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('empty'), ...expected, expectedCount: z.literal(0) }),
  z.object({ action: z.literal('recycle'), ...expected, expectedCount }),
  z.object({
    action: z.literal('move'), ...expected, expectedCount,
    destinationId: z.string().min(1), destinationPrivate: z.boolean()
  })
])

export default defineEventHandler(async event => {
  return deleteLibrary(getRouterParam(event, 'id')!, await readValidatedBody(event, schema.parse))
})
