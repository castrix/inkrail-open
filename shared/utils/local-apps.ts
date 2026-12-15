export const appProtocols = ['http', 'https', 'tcp'] as const
export type AppProtocol = typeof appProtocols[number]
export type PortScope = 'local' | 'network' | 'lan'
export type LocalApp = {
  id: string | null
  name: string
  icon: string
  port: number
  protocol: AppProtocol
  path: string
  kind: 'saved' | 'preset' | 'found'
  canStart: boolean
  canRestart?: boolean
  running: boolean | null
  scope: PortScope | null
  addresses: string[]
  status: number
}
export type AppDirectory = {
  owner: boolean
  checkedAt: number
  scanned: boolean
  scanError: boolean
  apps: LocalApp[]
}
export type AppDetails = {
  id: string
  name: string
  port: number
  protocol: AppProtocol
  path: string
  starter: string
  revision: string
}

export function localAddress(host: string) {
  return /^(?:127(?:\.\d{1,3}){3}|localhost|\[?::1\]?|::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i.test(host)
}
export function portScope(addresses:string[]): PortScope {
  if (addresses.some(address => address === '0.0.0.0' || address === '::')) return 'network'
  return addresses.every(localAddress) ? 'local' : 'lan'
}
export function validAppPath(value:string) {
  return value.startsWith('/') && !value.startsWith('//') && !/[\\?#\u0000-\u001f\u007f]/.test(value)
}

// Use the host the reader already reached for wildcard listeners. Never
// send a phone to its own loopback or treat a TCP port as a web page.
export function appLink(app: LocalApp, viewer: string) {
  if (!app.running || !app.scope || app.protocol === 'tcp' || !viewer || !validAppPath(app.path)) return ''
  if (app.scope === 'local' && !localAddress(viewer)) return ''
  const hosts = app.addresses.filter(address => app.scope !== 'lan' || !localAddress(address))
  const host = app.scope === 'network' ? viewer
    : hosts.find(ip => ip === viewer) || hosts.find(ip => !ip.includes(':')) || hosts[0]
  if (!host || !/^[A-Za-z0-9.:[\]_-]+$/.test(host)) return ''
  const domain = host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host
  try {
    const url = new URL(app.protocol+'://'+domain+':'+app.port)
    url.pathname = app.path
    return url.toString()
  } catch { return '' }
}
