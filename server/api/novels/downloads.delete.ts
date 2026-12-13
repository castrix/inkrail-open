import { z } from 'zod'
import { deleteNovelDownloads } from '../../services/novel-downloads'

const novelId = z.string().min(1).max(128)
const schema = z.union([
  z.object({ novelId, all: z.literal(true) }).strict(),
  z.object({ novelId, sourceChapterIds: z.array(z.string().min(1).max(500)).min(1).max(500) }).strict()
])

export default defineEventHandler(async event => {
  const input = schema.safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode: 400, statusMessage: 'Choose the chapters to delete.' })
  return deleteNovelDownloads(input.data.novelId, input.data)
})
