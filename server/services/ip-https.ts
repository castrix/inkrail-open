import { execFile } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { IpHttpsStatus } from '../../shared/utils/ip-https'
import { inspectIpCertificate, issueIpCertificate, sealIpCertificate, tailnetIP, unsealIpCertificate, type IpCertificate } from '../utils/ip-ca'
import { dataRoot, writeAtomic } from './storage'

const run = promisify(execFile)
const cli = async (args: string[]) => {
  const path = process.env.TAILSCALE_EXE || (process.platform === 'win32' ? 'C:\\Program Files\\Tailscale\\tailscale.exe' : 'tailscale')
  const { stdout } = await run(path, args, { windowsHide: true, timeout: 7500, maxBuffer: 1024 * 1024 })
  return stdout
}

type ServeConfig = {
  TCP?: Record<string, { TCPForward?: string, HTTPS?: boolean, HTTP?: boolean, TerminateTLS?: string }>
  AllowFunnel?: Record<string, boolean>
}

export function portState(config: ServeConfig, port: number) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Invalid Serve configuration')
  const entry = config.TCP?.[port]
  const publicPort = Object.entries(config.AllowFunnel || {}).some(([key, open]) => open && key.endsWith(':' + port))
  if (publicPort) return 'occupied'
  if (!entry) return 'free'
  if (entry.TCPForward === '127.0.0.1:' + port && !entry.TerminateTLS && !entry.HTTP && !entry.HTTPS) return 'private'
  return 'occupied'
}

type Bind = (entry: IpCertificate, port: number) => Promise<{ listening: () => boolean, close: () => void }>
export class IpHttps {
  private port: number
  private path: string
  private entry?: IpCertificate
  private server?: Awaited<ReturnType<Bind>>
  private opening?: Promise<IpHttpsStatus>
  private lastCheck?: { until: number, value: Promise<IpHttpsStatus> }
  private retry?: NodeJS.Timeout
  private online = false
  private closed = false

  constructor(private config: {
    appPort: number, root: string, secret: string, bind: Bind, command?: typeof cli
  }) {
    this.port = config.appPort + 1
    this.path = join(config.root, 'settings', 'ip-https', String(config.appPort) + '.bin')
  }
  private async command(args: string[]) { return (this.config.command || cli)(args) }
  private async network() {
    const [raw, ports] = await Promise.all([
      this.command(['status', '--json', '--peers=false']),
      this.command(['serve', 'status', '--json'])
    ])
    const state = JSON.parse(raw)
    if (state.BackendState !== 'Running' || state.Self?.Online === false) throw new Error('Not connected')
    const ip = (state.Self?.TailscaleIPs as string[] | undefined)?.find(tailnetIP)
    if (!ip) throw new Error('Missing address')
    // Some Tailscale versions report an empty Serve configuration as null.
    const config = JSON.parse(ports) ?? {}
    return { ip, route: portState(config, this.port), http: portState(config, this.config.appPort) }
  }
  private async load() {
    if (!this.entry && existsSync(this.path)) {
      this.entry = unsealIpCertificate(await readFile(this.path), this.config.secret, this.config.appPort)
    }
    return this.entry
  }
  async publicCA(pem: boolean) {
    const state = await this.status()
    if (!this.entry || !state.ca || state.ca.changed || state.ca.expires <= Date.now() ||
        state.https !== 'https://' + this.entry.ip + ':' + this.port) return
    const ca = new X509Certificate(this.entry.ca)
    if (ca.fingerprint256 !== state.ca.fingerprint) return
    return pem ? Buffer.from(ca.toString() + '\n') : ca.raw
  }
  async start() {
    if (this.closed || !existsSync(this.path)) return
    return this.check('startup')
  }
  status() {
    if (this.opening) return this.opening
    if (this.lastCheck && Date.now() < this.lastCheck.until) return this.lastCheck.value
    const value = this.check('inspect')
    this.lastCheck = { until: Date.now() + 4000, value }
    return value
  }
  enable(replace?: string) { return this.check('enable', replace) }
  private check(mode: 'inspect' | 'startup' | 'enable', replace?: string): Promise<IpHttpsStatus> {
    if (this.opening) return this.opening
    const job = this.reconcile(mode, replace).catch((): IpHttpsStatus => ({
      ready: false, problem: 'Could not read the certificate. Check the host clock, data folder and owner secret.'
    }))
    if (mode === 'inspect') return job
    this.lastCheck = undefined
    this.opening = job.finally(() => { this.opening = undefined })
    return this.opening
  }

  private async reconcile(mode: 'inspect' | 'startup' | 'enable', replace?: string): Promise<IpHttpsStatus> {
    const result: IpHttpsStatus = { ready: false }
    if (this.closed || !Number.isInteger(this.port) || this.port < 1025 || this.port > 65535 || !this.config.secret || this.config.secret.length < 32) {
      return { ...result, problem: 'Check the host port and owner session secret.' }
    }
    let net: Awaited<ReturnType<typeof this.network>>
    try { net = await this.network() }
    catch {
      this.online = false
      // Tailscale can finish signing in after Inkrail at PC startup. Retry
      // discovery without changing Serve or issuing a CA automatically.
      if (!this.closed && mode === 'startup') {
        clearTimeout(this.retry)
        this.retry = setTimeout(() => void this.start(), 60_000)
        this.retry.unref()
      }
      return { ...result, problem: 'Connect the host PC to Tailscale and check that Serve is available.' }
    }
    if (mode !== 'inspect') clearTimeout(this.retry)
    const { ip, route } = net
    result.https = 'https://' + ip + ':' + this.port
    if (net.http === 'private') result.setup = 'http://' + ip + ':' + this.config.appPort + '/https'
    const entry = await this.load()
    if (entry) result.ca = inspectIpCertificate(entry, ip)
    if (route === 'occupied' || (!entry && route === 'private')) {
      this.online = false
      return { ...result, problem: 'Tailscale port ' + this.port + ' is already in use. Its configuration was left untouched.' }
    }
    const stale = result.ca?.expired || result.ca?.changed
    if (stale || !entry) {
      this.online = false
      if (stale && mode !== 'inspect') {
        this.server?.close()
        this.server = undefined
      }
      if (mode !== 'enable' || (stale && replace !== result.ca?.fingerprint)) {
        return { ...result, action: stale ? 'replace' : 'generate' }
      }
      const fresh = await issueIpCertificate(ip)
      const sealed = sealIpCertificate(fresh, this.config.secret, this.config.appPort)
      const info = inspectIpCertificate(fresh, ip)
      if (this.closed) throw new Error('Closing')
      await writeAtomic(this.path, sealed)
      this.entry = fresh
      result.ca = info
    }
    if (!this.server?.listening() && mode !== 'inspect' && !this.closed) {
      try {
        this.server = await this.config.bind(this.entry!, this.port)
        if (this.closed) this.server.close()
      } catch {
        this.online = false
        return { ...result, action: 'connect', problem: 'Could not start HTTPS on the PC. Check local port ' + this.port + '.' }
      }
    }
    let linked = route === 'private'
    if (!linked && mode === 'enable' && this.server?.listening() && !this.closed) {
      // Recheck after key generation. Never overwrite another service, use
      // Funnel, clear Serve, or accept a port or forwarding target over HTTP.
      try {
        const current = await this.network()
        if (current.ip !== ip || current.route === 'occupied') throw new Error('Port changed')
        if (current.route === 'free') {
          await this.command(['serve', '--bg', '--tcp=' + this.port, 'tcp://127.0.0.1:' + this.port])
        }
        const after = await this.network()
        linked = after.ip === ip && after.route === 'private'
      } catch { linked = false }
    }
    this.online = Boolean(linked && this.server?.listening() && !this.closed)
    if (!this.online) {
      return { ...result, action: 'connect', problem: 'HTTPS is offline. Reconnect to resume with the same CA.' }
    }
    return { ...result, ready: true }
  }
  close() {
    this.closed = true
    clearTimeout(this.retry)
    this.online = false
    this.server?.close()
  }
}

let instance: IpHttps | undefined
export function installIpHttps(bind: Bind) {
  const server = new IpHttps({
    appPort: Number(process.env.NITRO_PORT || process.env.PORT || 3000),
    root: dataRoot(),
    secret: process.env.OWNER_SESSION_SECRET || useRuntimeConfig().ownerSessionSecret,
    bind
  })
  instance = server
  void server.start()
  return server
}
export function ipHttps() { return instance }
