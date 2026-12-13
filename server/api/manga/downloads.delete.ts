import { z } from 'zod'
import { deleteMangaDownloads } from '../../services/manga-downloads'

const id = z.string().min(1).max(128)
const schema = z.union([
  z.object({ novelId: id, all: z.literal(true) }).strict(),
  z.object({ novelId: id, sourcePageIds: z.array(z.string().min(1).max(500)).min(1).max(20000) }).strict()
])

export default defineEventHandler(async event => {
  const input = schema.safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode: 400, statusMessage: 'Choose the pages to delete.' })
  return deleteMangaDownloads(input.data.novelId, input.data)
})
