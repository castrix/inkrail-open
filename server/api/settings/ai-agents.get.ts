import { agentAccess } from '../../utils/agent-access'
import { agentSettings } from '../../services/ai/settings'
import { finishBrowser } from '../../services/ai/browser-login'
import { usageReport } from '../../services/ai/usage'

export default defineEventHandler(async event => {
  const secure = agentAccess(event)
  const query = getQuery(event)
  if ('code' in query || 'error' in query || 'state' in query) {
    const tls = 'encrypted' in event.node.req.socket && event.node.req.socket.encrypted === true
    const origin = (tls ? 'https://' : 'http://') + getHeader(event,'host')
    const success = secure && typeof query.state === 'string' && await finishBrowser(origin,query.state,
      typeof query.code === 'string' && !query.error ? query.code : '')
    setHeader(event, 'referrer-policy','no-referrer')
    return sendRedirect(event, '/agent-return.html' + (success ? '#connected' : '#cancelled'), 303)
  }
  if (query.usage === '1') return usageReport(secure,query.refresh === '1')
  return agentSettings(secure,query.refresh === '1')
})
