import { z } from 'zod'
import { jobCategory, resumeJobs } from '~/server/services/job-queue'

const request = z.object({ category: jobCategory }).strict()
export default defineEventHandler(async event => {
  const input = request.safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode: 400, statusMessage: 'Choose a queue tab to resume.' })
  return resumeJobs(input.data)
})
