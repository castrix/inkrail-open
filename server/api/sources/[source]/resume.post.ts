import { requireOwner } from '../../../utils/auth'
import { sessionSettings } from '../../../services/browser'
import { resumeJobs } from '../../../services/job-queue'

export default defineEventHandler(async event => {
  requireOwner(event)
  const source = getRouterParam(event,'source')!
  const settings = await sessionSettings(event)
  if (!settings.sources.some(item => item.id === source && item.enabled)) {
    throw createError({statusCode:404, statusMessage:'Enable this source in Browse first.'})
  }
  return resumeJobs({ waitingSource:source })
})
