import { isError } from 'h3'
import { agentAccess } from '../../utils/agent-access'
import { agentAction, changeAgents } from '../../services/ai/settings'
import { AgentFailure } from '../../services/ai/errors'

export default defineEventHandler(async event => {
  const secure = agentAccess(event)
  const body = agentAction.safeParse(await readBody(event).catch(() => null))
  if (!body.success) throw createError({ statusCode: 400, statusMessage: 'Check your provider, credentials and model selection.' })
  try {
    return await changeAgents(body.data, secure, getHeader(event, 'origin'))
  } catch (error) {
    if (isError(error)) throw error
    if (error instanceof AgentFailure) throw createError({ statusCode: 422, statusMessage: error.message })
    throw createError({ statusCode: 503, statusMessage: 'Connection check failed. Check the host and try again.' })
  }
})
