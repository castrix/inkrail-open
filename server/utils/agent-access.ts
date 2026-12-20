import { createError, getHeader, setHeader, type H3Event } from 'h3'
import { requireOwner } from './auth'
import { directCloudHost } from './cloud-host'

export function agentAccess(event: H3Event) {
  setHeader(event, 'cache-control', 'private, no-store')
  const local = directCloudHost(event)
  if (!local || !useRuntimeConfig().authBypass) requireOwner(event)
  if (event.method !== 'GET') {
    const origin = getHeader(event, 'origin')
    const site = getHeader(event, 'sec-fetch-site')
    if (!origin || !URL.canParse(origin) || new URL(origin).host !== getHeader(event, 'host') ||
        (site && site !== 'same-origin') || getHeader(event, 'x-inkrail-agents') !== '1' ||
        !/^application\/json(?:;|$)/i.test(getHeader(event, 'content-type') || '')) {
      throw createError({ statusCode: 403, statusMessage: 'Use AI agents in Inkrail settings.' })
    }
    if (Number(getHeader(event, 'content-length')) > 8192) throw createError({ statusCode: 413, statusMessage: 'Settings request too large.' })
  }
  return local || ('encrypted' in event.node.req.socket && event.node.req.socket.encrypted === true)
}
