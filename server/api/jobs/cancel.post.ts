import { z } from 'zod'
import { categoryTypes, jobCategory } from '~/server/services/job-queue'
import { cancelJobs } from '~/server/services/job-cancellation'

const target = { category:jobCategory, key:z.string().regex(/^[0-9a-f]{64}$/) }
const request = z.union([
  z.object({ ...target, id:z.string().min(1).max(200) }).strict(),
  z.object({ ...target, group:z.enum(['failed','queued','running']) }).strict()
])
export default defineEventHandler(async event => {
  const input = request.safeParse(await readBody(event))
  if (!input.success) throw createError({statusCode:400,statusMessage:'Select a job or a queue section to cancel.'})
  return cancelJobs(categoryTypes(input.data.category),input.data)
})
