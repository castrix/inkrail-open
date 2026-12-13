import { z } from 'zod'
import { ensureDefaultLibrary } from '~/server/services/libraries'
import { saveLibrary } from '~/server/services/library-lifecycle'

const schema = z.object({ name: z.string().trim().min(1).max(60), isPrivate: z.boolean().default(false) })

export default defineEventHandler(async event => {
  const data = await readValidatedBody(event, schema.parse)
  await ensureDefaultLibrary()
  return saveLibrary(null, data)
})
