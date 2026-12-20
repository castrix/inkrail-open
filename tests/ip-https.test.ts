import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes, X509Certificate } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { IpHttps, portState } from '../server/services/ip-https'
import { inspectIpCertificate, issueIpCertificate, tailnetIP, unsealIpCertificate } from '../server/utils/ip-ca'

const ip = '100.87.7.21'
const secret = randomBytes(32).toString('hex')
let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'inkrail-ip-test-')) })
afterEach(() => { if (root.startsWith(join(tmpdir(), 'inkrail-ip-test-'))) rmSync(root, { recursive: true, force: true }) })

function setup() {
  const state = { ip, active: true, occupied: false, linked: false, listening: false, starts: 0, writes: 0 }
  const command = async (args: string[]) => {
    if (args.join(' ') === 'status --json --peers=false') return JSON.stringify({
      BackendState: state.active ? 'Running' : 'Stopped', Self: { TailscaleIPs: [state.ip] }
    })
    if (args.join(' ') === 'serve status --json') return JSON.stringify({ TCP: {
      4010: { TCPForward: '127.0.0.1:4010' },
      4011: state.occupied ? { HTTPS: true } : state.linked ? { TCPForward: '127.0.0.1:4011' } : undefined
    } })
    if (args.join(' ') !== 'serve --bg --tcp=4011 tcp://127.0.0.1:4011') throw new Error('unexpected Serve command')
    state.linked = true
    state.writes++
    return ''
  }
  const bind = async () => {
    state.starts++
    state.listening = true
    return { listening: () => state.listening, close: () => { state.listening = false } }
  }
  const open = () => new IpHttps({ root, secret, appPort: 4010, bind, command })
  return { open, state }
}

describe('Private IP HTTPS', () => {
  it('requires a single Tailscale IPv4 with no user-supplied hostname, prefix or port', async () => {
    for (const bad of ['100.63.1.1','100.128.0.1','100.96.2.4:99','::1','100.70.4.256','example.net','127.0.0.1','10.1.2.3']) {
      expect(tailnetIP(bad)).toBe(false)
      await expect(issueIpCertificate(bad)).rejects.toThrow()
    }
    expect(tailnetIP('100.64.0.1')).toBe(true)
    expect(tailnetIP('100.127.255.254')).toBe(true)
  })
  it('refuses another service, terminated TLS and public Funnel routes', () => {
    for (const item of [{ HTTPS: true }, { TCPForward: '127.0.0.1:4012' },
      { TCPForward: '127.0.0.1:4011', TerminateTLS: 'node.example.invalid' }]) {
      expect(portState({ TCP: { 4011: item } }, 4011)).toBe('occupied')
    }
    expect(portState({ AllowFunnel: { 'example.invalid:4011': true } }, 4011)).toBe('occupied')
  })
  it('makes no changes while disconnected or on an occupied port', async () => {
    const { open, state } = setup()
    const app = open()
    state.active = false
    expect((await app.enable()).ready).toBe(false)
    state.active = true
    state.occupied = true
    expect((await app.enable()).problem).toMatch(/already in use/)
    expect(await app.publicCA(false)).toBeUndefined()
    expect(state.starts + state.writes).toBe(0)
  })
  it('serves only a public CA, encrypts the host key and reuses the same fingerprint on restart', async () => {
    const { open, state } = setup()
    const app = open()
    expect((await app.status()).action).toBe('generate')
    expect(await app.publicCA(false)).toBeUndefined()
    const [info, second] = await Promise.all([app.enable(), app.enable()])
    expect(info.ready).toBe(true)
    expect(info).toEqual(second)
    expect(state.writes).toBe(1)
    expect(info.setup).toBe('http://' + ip + ':4010/https')
    expect(info.https).toBe('https://' + ip + ':4011')
    const der = (await app.publicCA(false))!
    const pem = (await app.publicCA(true))!
    const ca = new X509Certificate(der)
    expect(ca.ca).toBe(true)
    expect(ca.fingerprint256).toBe(info.ca?.fingerprint)
    expect(ca.raw).toEqual(new X509Certificate(pem).raw)
    expect(pem.toString()).not.toContain('PRIVATE')
    expect(JSON.stringify(info)).not.toContain('BEGIN')
    const file = join(root, 'settings', 'ip-https', '4010.bin')
    const encrypted = readFileSync(file)
    expect(encrypted.toString()).not.toContain('PRIVATE')
    expect(() => unsealIpCertificate(encrypted, secret, 4011)).toThrow()
    const entry = unsealIpCertificate(encrypted, secret, 4010)
    expect(Object.keys(entry).sort()).toEqual(['ca', 'cert', 'ip', 'key'])
    const leaf = new X509Certificate(entry.cert)
    expect(leaf.checkIP(ip)).toBe(ip)
    expect(leaf.checkIP('100.87.7.22')).toBeUndefined()
    expect(leaf.verify(ca.publicKey)).toBe(true)
    expect(leaf.keyUsage).toEqual(['1.3.6.1.5.5.7.3.1'])
    expect(inspectIpCertificate(entry, ip, info.ca!.expires + 1000).expired).toBe(true)
    app.close()
    expect(state.listening).toBe(false)
    const again = open()
    expect((await again.start())?.ready).toBe(true)
    expect((await again.enable()).ca).toEqual(info.ca)
    expect(state.writes).toBe(1)
    state.linked = false
    expect((await again.enable()).ca).toEqual(info.ca)
    expect(state.writes).toBe(2)
    again.close()
    encrypted[32] = encrypted[32]! ^ 1
    writeFileSync(file, encrypted)
    const corrupted = open()
    expect((await corrupted.enable()).problem).toMatch(/owner secret/)
    expect(readFileSync(file)).toEqual(encrypted)
  }, 30000)
  it('never replaces a CA on its own or on a stale confirmation', async () => {
    const { open, state } = setup()
    const app = open()
    const one = await app.enable()
    state.ip = '100.88.8.22'
    expect((await app.enable()).action).toBe('replace')
    expect(await app.publicCA(false)).toBeUndefined()
    expect(state.listening).toBe(false)
    expect((await app.enable('wrong')).ca?.fingerprint).toBe(one.ca?.fingerprint)
    const replacement = await app.enable(one.ca?.fingerprint)
    expect(replacement.ready).toBe(true)
    expect(replacement.ca?.fingerprint).not.toBe(one.ca?.fingerprint)
    expect(new X509Certificate((await app.publicCA(false))!).fingerprint256).toBe(replacement.ca?.fingerprint)
    expect(state.writes).toBe(1)
    app.close()
  }, 30000)
})
