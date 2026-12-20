import { createServer } from 'node:https'
import type { IncomingMessage } from 'node:http'
import { toNodeListener } from 'h3'
import { installIpHttps } from '../services/ip-https'

export default defineNitroPlugin(app => {
  // Reuse Inkrail auth, API and byte ranges. Tailscale's private TCP forward carries TLS intact.
  const listen = toNodeListener(app.h3App)
  const manager = installIpHttps(async (identity, port) => {
    const host = identity.ip + ':' + port
    const accept = (req: IncomingMessage) => {
      if (req.headers.host !== host || !req.url?.startsWith('/') || req.url.startsWith('//')) return false
      // The TCP forward appears to be loopback. Never grant host-PC privileges.
      req.headers['x-forwarded-host'] = host
      req.headers['x-forwarded-proto'] = 'https'
      return true
    }
    const server = createServer({ cert: identity.cert, key: identity.key, minVersion: 'TLSv1.2' }, (req, res) => {
      if (!accept(req)) { res.writeHead(421); res.end(); return }
      void listen(req, res)
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
        server.off('error', reject)
        resolve()
      })
    })
    return {
      listening: () => server.listening,
      close() {
        server.close()
        server.closeAllConnections()
      }
    }
  })
  app.hooks.hook('close', () => manager.close())
})
