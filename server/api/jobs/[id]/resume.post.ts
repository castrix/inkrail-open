import { resumeJobs } from '~/server/services/job-queue'

export default defineEventHandler(async event => {
  const id = getRouterParam(event, 'id')!
  const result = await resumeJobs({ id })
  if (!result.resumed) throw createError({ statusCode: 409, statusMessage: 'This job cannot be resumed. Refresh the queue and check its source.' })
  return result
})
