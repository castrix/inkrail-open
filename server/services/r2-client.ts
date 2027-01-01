import { AwsClient } from 'aws4fetch'
import { sendParts, type multipartDigests, type MultipartSource } from './r2-multipart'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dataRoot } from './storage'
import { join } from 'node:path'

export type R2Credentials = { endpoint: string, key: string, secret: string, bucket: string }
export class R2Error extends Error {
  constructor(public readonly code: 'config' | 'unavailable' | 'denied' | 'missing' | 'integrity' | 'invalid' | 'rate', public readonly status = 0) {
    super('R2: ' + code + (status ? ' (HTTP ' + status + ')' : ''))
  }
}

const bucketPattern = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/
const profilePath = () => join(dataRoot(), 'settings', 'cloud-r2.dpapi')
const environmentReady = () => !!(process.env.INKRAIL_R2_ENDPOINT && process.env.INKRAIL_R2_BUCKET &&
  process.env.INKRAIL_R2_ACCESS_KEY_ID && process.env.INKRAIL_R2_SECRET_ACCESS_KEY)

export function r2Configured() {
  return !!process.env.INKRAIL_R2_PROFILE || environmentReady() || (process.platform === 'win32' && existsSync(profilePath()))
}

// Keep the key out of arguments, logs and temporary files. Only the Windows
// account that created a profile can decrypt it.
async function dpapi(input: Buffer, action: 'Protect' | 'Unprotect'): Promise<Buffer> {
  if (process.platform !== 'win32' || !process.env.SystemRoot) throw new R2Error('config')
  const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = [
    "$ErrorActionPreference='Stop'", 'Add-Type -AssemblyName System.Security',
    '$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$result=[Security.Cryptography.ProtectedData]::' + action + '($data,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))'
  ].join(';')
  return new Promise((resolve, reject) => {
    const child = spawn(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: 15000
    })
    const failed = () => reject(new R2Error('config'))
    let encoded = ''
    child.once('error', failed)
    child.stdin.once('error', failed)
    child.stdout.setEncoding('ascii').on('data', data => { encoded += data })
    child.once('close', code => {
      if (code !== 0 || !encoded) return failed()
      resolve(Buffer.from(encoded, 'base64'))
    })
    child.stdin.end(input.toString('base64'))
  })
}

async function windowsProfile(name?: string): Promise<R2Credentials> {
  if (name && (!bucketPattern.test(name) || !process.env.LOCALAPPDATA)) throw new R2Error('config')
  const path = name ? join(process.env.LOCALAPPDATA!, 'Inkrail', 'r2-' + name + '.dpapi') : profilePath()
  const data = await dpapi(await readFile(path), 'Unprotect')
  const config = JSON.parse(data.toString('utf8'))
  if (name && config.bucket !== name) throw new R2Error('config')
  return config
}

export async function saveR2Profile(config: R2Credentials) {
  if (r2Configured() || process.platform !== 'win32') throw new R2Error('config')
  const client = createR2Client(config)
  await client.list('inkrail/backup/')
  const sealed = await dpapi(Buffer.from(JSON.stringify(config)), 'Protect')
  await mkdir(join(dataRoot(), 'settings'), { recursive: true })
  await writeFile(profilePath(), sealed, { flag: 'wx', mode: 0o600 })
  cached = Promise.resolve(client)
}

export function r2KeyPath(name: string) {
  const parts = name.split('/')
  if (!name || parts.some(part => !part || part === '.' || part === '..' || /[\\\0\r\n]/.test(part)) || Buffer.byteLength(name) > 1024) throw new R2Error('invalid')
  return parts.map(part => encodeURIComponent(part).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase())).join('/')
}

export function createR2Client(config: R2Credentials) {
  const endpoint = config.endpoint?.replace(/\/$/, '')
  if (!/^https:\/\/[0-9a-f]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/.test(endpoint) ||
      !bucketPattern.test(config.bucket) || !config.key || !config.secret) throw new R2Error('config')
  const signer = new AwsClient({ accessKeyId: config.key, secretAccessKey: config.secret, service: 's3', region: 'auto', retries: 0 })
  const root = endpoint + '/' + config.bucket
  const identity = createHash('sha256').update(root).digest('hex')
  async function request(url: string, init: RequestInit = {}) {
    try {
      const signed = await signer.sign(url, { ...init, redirect: 'error', signal: init.signal || AbortSignal.timeout(30000) })
      const result = await fetch(signed)
      if (result.ok) return result
      await result.body?.cancel().catch(() => {})
      const n = result.status
      throw new R2Error(n === 401 || n === 403 ? 'denied' : n === 404 ? 'missing' : n === 429 ? 'rate' : n >= 500 || n === 408 ? 'unavailable' : 'invalid', n)
    } catch (error) {
      // Never expose an SDK exception, a signed URL or request headers.
      if (error instanceof R2Error) throw error
      throw new R2Error('unavailable')
    }
  }
  return {
    identity, bucket: config.bucket,
    async sign(name: string, seconds = 1800, attachment?: string) {
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400) throw new R2Error('invalid')
      const url = new URL(root + '/' + r2KeyPath(name))
      url.searchParams.set('X-Amz-Expires', String(seconds))
      if (attachment) {
        const filename = encodeURIComponent(attachment).replace(/['()]/g, c => '%' + c.charCodeAt(0).toString(16))
        url.searchParams.set('response-content-disposition', "attachment; filename*=UTF-8''" + filename)
      }
      return (await signer.sign(url.toString(), { method: 'GET', aws: { signQuery: true } })).url
    },
    async put(name: string, body: Blob, type: string, md5: string, options: { signal?: AbortSignal, createOnly?: boolean, match?: string, noStore?: boolean } = {}) {
      const response = await request(root + '/' + r2KeyPath(name), {
        method: 'PUT', body,
        // Large archives may share the uplink with a whole batch of images.
        signal: options.signal || AbortSignal.timeout(60_000 + Math.ceil(body.size / 512)),
        headers: {
          'Content-Type': type, 'Content-MD5': Buffer.from(md5, 'hex').toString('base64'),
          'Cache-Control': options.createOnly || options.noStore ? 'private, no-store' : 'private, max-age=900',
          ...(options.match ? { 'If-Match': '"' + options.match + '"' } : {}),
          ...(options.createOnly ? { 'If-None-Match': '*' } : {})
        }
      })
      const etag = response.headers.get('etag')?.replaceAll('"', '')
      await response.body?.cancel()
      if (etag !== md5) throw new R2Error('integrity')
    },
    async putMultipart(name: string, body: MultipartSource, type: string, plan: Awaited<ReturnType<typeof multipartDigests>>) {
      const ok = await sendParts(request, root + '/' + r2KeyPath(name), body, type, plan)
      if (!ok) throw new R2Error('integrity')
    },
    async remove(name: string) {
      const response = await request(root + '/' + r2KeyPath(name), { method: 'DELETE', signal: AbortSignal.timeout(8000) })
      await response.body?.cancel()
    },
    async head(name: string, signal?: AbortSignal) {
      const response = await request(root + '/' + r2KeyPath(name), { method: 'HEAD', signal })
      return { size: Number(response.headers.get('content-length')), etag: response.headers.get('etag')?.replaceAll('"', ''), type: response.headers.get('content-type') }
    },
    async list(prefix: string, continuation?: string, signal?: AbortSignal) {
      const query = new URLSearchParams({ 'list-type':'2', prefix, 'encoding-type': 'url', 'max-keys':'1000' })
      if (continuation) query.set('continuation-token', continuation)
      return (await request(root + '?' + query, { signal })).text()
    }
  }
}

export type R2Client = ReturnType<typeof createR2Client>
let cached: Promise<R2Client> | undefined
export function r2Client(): Promise<R2Client> {
  if (!r2Configured()) throw new R2Error('config')
  if (!cached) {
    const profile = process.env.INKRAIL_R2_PROFILE
    const settings = profile || !environmentReady() ? windowsProfile(profile) : Promise.resolve({
      endpoint: process.env.INKRAIL_R2_ENDPOINT!, key: process.env.INKRAIL_R2_ACCESS_KEY_ID!,
      secret: process.env.INKRAIL_R2_SECRET_ACCESS_KEY!, bucket: process.env.INKRAIL_R2_BUCKET!
    })
    cached = settings.then(createR2Client).catch(() => { cached = undefined; throw new R2Error('config') })
  }
  return cached
}
