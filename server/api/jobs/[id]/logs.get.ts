import { jobLog } from '../../../services/job-log'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const id = getRouterParam(event, 'id')
  const log = id && id.length <= 128 ? await jobLog(id) : null
  if (!log) throw createError({ statusCode:404, statusMessage:'Job not found' })
  return log
})
