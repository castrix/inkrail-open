import { getHeader, type H3Event } from 'h3'
import { isLoopbackHost } from './loopback'

// A reverse proxy may reach the server on localhost. Never trust forwarded
// addresses or an external Origin for entering long-lived cloud credentials.
export function localCredentialForm(event: H3Event) {
  return process.platform === 'win32' && directCloudHost(event)
}

export function directCloudHost(event: H3Event) {
  const peer = event.node.req.socket?.remoteAddress
  const host = getHeader(event, 'host')
  const origin = getHeader(event, 'origin')
  return !!peer && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer) &&
    isLoopbackHost(host) && !Object.keys(event.node.req.headers).some(key => /^(?:forwarded|x-forwarded-|x-real-ip|tailscale-|cf-connecting-)/.test(key)) &&
    (event.method === 'GET' || (!!origin && (origin === 'http://' + host || origin === 'https://' + host)))
}
