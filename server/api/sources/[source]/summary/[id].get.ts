import { z } from 'zod'
import { sourceSummary } from '~/server/services/source-summary'
import { rememberSourceCovers } from '~/server/services/source-cover-cache'
import { labelSourceResults } from '~/server/services/source-result-state'

export default defineEventHandler(async event => {
  const source = z.string().regex(/^[a-z][a-z0-9.-]{0,79}$/).parse(getRouterParam(event, 'source'))
  const id = z.string().min(1).max(500).parse(getRouterParam(event, 'id'))
  const summary = await sourceSummary(source, id)
  rememberSourceCovers(source, [summary])
  return (await labelSourceResults(source, [summary]))[0]
})
