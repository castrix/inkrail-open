import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, freemem } from 'node:os'
import { delimiter, resolve } from 'node:path'
import { promisify } from 'node:util'
import artifacts from '../../../scripts/tachiyomi/dependencies.json'
import { javaTool } from '../../../scripts/tachiyomi/java.mjs'
import type { AdapterPackage, InstalledTachi } from '../../../shared/utils/tachiyomi'
import { scraperProxyUrl } from '../scraper-dns'
import { dataRoot, writeAtomic } from '../storage'

const run = promisify(execFile)
const home = resolve('.runtime/inkrail-extensions')
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const classpath = (scope: string, folder: string) => [resolve(home, folder), ...artifacts.filter(row => row.scope === scope).map(row => {
  const [,name,version] = row.artifact.split(':')
  return resolve(home, scope, name + '-' + version + '.jar')
})].join(delimiter)
const verifier = classpath('tools', 'verifier')
const engine = classpath('lib', 'classes')
const installMessage = 'Tachiyomi support needs repair. Reopen Inkrail setup on the host and retry.'
const javaEnvironment = () => Object.fromEntries(['Path', 'PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'JAVA_HOME', 'LANG']
  .filter(k => process.env[k]).map(k => [k, process.env[k]]))
export const runtimeRoot = () => resolve(dataRoot(), 'tachiyomi')

async function adapterJava() {
  try {
    const [ready] = await Promise.all([
      readFile(resolve(home,'ready.json'),'utf8'), access(resolve(home,'verifier/PackageTool.class')),
      access(resolve(home, 'classes/inkrail/InkrailKt.class'))
    ])
    const { version, dependencies, provider } = JSON.parse(ready)
    if (version !== 1 || dependencies !== sha(JSON.stringify(artifacts))) return
    const java = javaTool(home, provider)
    if (java !== 'java') await access(java)
    return java
  } catch { return undefined }
}

export async function runtimeAvailable() {
  return !!await adapterJava()
}

type Identity = Pick<InstalledTachi, 'packageName' | 'origin' | 'adapter'>
const namespace = (pkg: Identity) => sha((pkg.origin?.repoId || 'kei') + '/' + pkg.packageName)
function artifactPath(pkg: Identity) {
  if (!pkg.adapter || !/^[a-f0-9]{64}$/.test(pkg.adapter.sha256)) throw new Error('Reinstall this extension from Browse.')
  return resolve(runtimeRoot(), 'packages', namespace(pkg), pkg.adapter.sha256 + '.jar')
}

// Both inputs are signed archives. Only after identity and signature verification
// can the install process translate DEX to JVM classes or publish a local package.
async function prepare(bytes: Buffer, format: 'jar' | 'apk', key: string, packageName: string, version: string, pkg?: Identity) {
  const java = await adapterJava()
  if (!java) throw new Error(installMessage)
  const staging = resolve(runtimeRoot(), 'staging')
  await mkdir(staging, { recursive:true })
  const base = resolve(staging, randomBytes(16).toString('hex'))
  const input = base + '.' + format
  const target = base + '.jar'
  const convert = format === 'apk' && !!pkg
  await writeFile(input, bytes, { flag: 'wx', mode: 0o600 })
  try {
    const args = ['-Xmx224m','-XX:ActiveProcessorCount=2','-cp',verifier,'PackageTool',input,key,packageName,version]
    if (convert) args.push(target)
    const result = await run(java, args, { windowsHide:true, timeout:60_000, env:javaEnvironment() }).catch(error => {
      if (error.code === 'ENOENT') throw new Error(installMessage)
      throw new Error('Could not verify or prepare this ' + format.toUpperCase() + '. Check the publisher, package version and compatibility.')
    })
    const [fingerprint, entry] = result.stdout.trim().split(/\r?\n/).at(-1)!.split(' ')
    if (!/^[a-f0-9]{64}$/.test(fingerprint) || (key !== 'inspect' && key !== fingerprint) ||
        !/^[\w$]+(?:\.[\w$]+)*$/.test(entry)) throw new Error('Invalid extension signature or entry point.')
    const jar = convert ? await readFile(target) : bytes
    const adapter: AdapterPackage = { sha256: sha(jar), entry, format }
    if (pkg) {
      const dest = artifactPath({ ...pkg, adapter })
      if (!await readFile(dest).then(old => sha(old) === adapter.sha256, () => false)) await writeAtomic(dest, jar)
    }
    return { fingerprint, adapter }
  } finally {
    await rm(input,{ force:true }).catch(() => {})
    if (convert) await rm(target,{ force:true }).catch(() => {})
  }
}

export async function apkFingerprint(bytes: Buffer, name: string, version: string) {
  return (await prepare(bytes,'apk','inspect',name,version)).fingerprint
}
export async function installPackage(bytes: Buffer, format: 'jar' | 'apk', pkg: Identity & { version: string, origin: NonNullable<Identity['origin']> }) {
  return (await prepare(bytes,format,pkg.origin.publisher,pkg.packageName,pkg.version,pkg)).adapter
}

type Pending = { resolve: (value: any) => void, reject: (err: Error) => void, timer: ReturnType<typeof setTimeout> }
type Frame = { id: number, result: any, error?: string, bytes: number }
const frameLimit = 32 * 1024 * 1024
const pool = new Map<string, Worker>()
const waiting: (() => void)[] = []
const wake = () => waiting.shift()?.()
const unavailable = () => new Error('This extension could not start or stopped unexpectedly. Check compatibility or reinstall it in Browse.')

// Isolate by publisher, package and version. Communication is only over private
// process pipes. Page bytes are framed separately to avoid base64 on this path.
class Worker {
  pending = new Map<number, Pending>()
  idle?: ReturnType<typeof setTimeout>
  child?: ChildProcessWithoutNullStreams
  ready: Promise<ChildProcessWithoutNullStreams>
  retired = false
  last = Date.now()
  private sequence = 0
  private data: Buffer = Buffer.alloc(0)
  private image?: { header: Frame, payload: Buffer, offset: number }

  constructor(public key: string, pkg: Identity) {
    this.ready = this.start(pkg)
  }
  private async start(pkg: Identity) {
    const jar = artifactPath(pkg)
    const java = await adapterJava()
    if (!java) throw new Error(installMessage)
    if (sha(await readFile(jar)) !== pkg.adapter!.sha256) throw new Error('The extension files changed. Reinstall the package in Browse.')
    const cwd = resolve(runtimeRoot(), 'settings', namespace(pkg))
    await mkdir(cwd, { recursive:true })
    const proxy = await scraperProxyUrl()
    const args = ['-Xms12m','-Xmx192m','-XX:ActiveProcessorCount=3','-XX:+UseSerialGC','-Dfile.encoding=UTF-8',
      '-Djava.awt.headless=true','-Duser.home=' + cwd,'-Dinkrail.data=' + cwd]
    if (proxy) args.push('-Dhttps.proxyHost=127.0.0.1', '-Dhttps.proxyPort=' + new URL(proxy).port)
    if (this.retired) throw unavailable()
    const child = this.child = spawn(java, [...args, '-cp',engine,'inkrail.InkrailKt',jar,pkg.adapter!.entry], {
      cwd, windowsHide:true, env:javaEnvironment(), stdio:['pipe','pipe','pipe']
    })
    child.stdout.on('data', (chunk: Buffer) => {
      try { this.receive(chunk) } catch { this.stop(new Error('Invalid extension response.')) }
    })
    child.stderr.resume()
    child.stdin.on('error', () => this.stop())
    child.once('error', () => this.stop())
    child.once('exit', () => this.stop())
    return child
  }

  private receive(chunk: Buffer) {
    let input = this.data.length ? Buffer.concat([this.data,chunk]) : chunk
    this.data = Buffer.alloc(0)
    while (input.length) {
      if (this.image) {
        const { header, payload, offset } = this.image
        const take = Math.min(input.length,payload.length - offset)
        input.copy(payload,offset,0,take)
        input = input.subarray(take)
        this.image.offset += take
        if (offset + take === payload.length) {
          this.image = undefined
          this.finish(header,{ contentType: header.result, bytes:payload })
        }
        continue
      }
      if (input.length < 4) { this.data = input; return }
      const size = input.readUInt32BE(0)
      if (!size || size > frameLimit) throw unavailable()
      if (input.length < size + 4) { this.data = input; return }
      const header: Frame = JSON.parse(input.toString('utf8',4,4+size))
      input = input.subarray(4+size)
      if (!this.pending.has(header.id) || !Number.isSafeInteger(header.bytes) || header.bytes < 0 || header.bytes > frameLimit) throw unavailable()
      if (header.bytes) this.image = { header, payload:Buffer.allocUnsafe(header.bytes), offset:0 }
      else this.finish(header,header.result)
    }
  }

  private finish(header: Frame, value: any) {
    const task = this.pending.get(header.id)!
    clearTimeout(task.timer)
    this.pending.delete(header.id)
    if (header.error) task.reject(new Error(header.error))
    else task.resolve(value)
    if (this.pending.size) return
    this.last = Date.now()
    if (this.retired) { this.stop(); return }
    this.idle = setTimeout(() => this.stop(), 180000)
    this.idle.unref()
    wake()
  }
  send(op: string, body: Record<string,unknown>): Promise<any> {
    clearTimeout(this.idle)
    const id = ++this.sequence
    const packet = JSON.stringify({ ...body, op, id }) + '\n'
    if (Buffer.byteLength(packet) > frameLimit) throw new Error('Extension input too large.')
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => this.stop(new Error('The extension timed out.')), 62000)
      this.pending.set(id, { resolve,reject,timer })
      void this.ready.then(child => {
        if (this.pending.has(id)) child.stdin.write(packet)
      }).catch(error => this.stop(error.code === 'ENOENT' ? unavailable() : error))
    })
  }
  stop(error = unavailable()) {
    this.retired = true
    clearTimeout(this.idle)
    if (pool.get(this.key) === this) pool.delete(this.key)
    const child = this.child
    if (child && child.exitCode === null && !child.killed) {
      child.stdin.end()
      // Ensure a stalled third-party call cannot keep its worker alive.
      const timer = setTimeout(() => { if (child.exitCode === null && !child.killed) child.kill() }, 2000)
      timer.unref()
      child.once('exit', () => clearTimeout(timer))
    }
    this.child = undefined
    for (const job of this.pending.values()) { clearTimeout(job.timer); job.reject(error) }
    this.pending.clear()
    wake()
  }
}

const poolKey = (pkg: Identity) => namespace(pkg) + '/' + pkg.adapter?.sha256
export async function adapterRequest<T = any>(pkg: Identity, op: string, body: Record<string,unknown> = {}): Promise<T> {
  if (!pkg.adapter) throw new Error('Reinstall this extension from Browse to use the Inkrail adapter.')
  const key = poolKey(pkg)
  for (;;) {
    const active = pool.get(key)
    if (active && !active.retired) return active.send(op,body)
    const capacity = Math.max(1,Math.min(4,availableParallelism(),Math.floor(freemem() / 512 / 1024 / 1024)))
    if (pool.size >= capacity) {
      const idle = [...pool.values()].filter(w => !w.pending.size).sort((a,b) => a.last - b.last)[0]
      if (idle) idle.stop()
      else {
        if (waiting.length >= 128) throw new Error('Extension workers are busy. Try again shortly.')
        await new Promise<void>(resume => waiting.push(resume))
        continue
      }
    }
    const worker = new Worker(key,pkg)
    pool.set(key,worker)
    return worker.send(op,body)
  }
}

export async function retirePackage(pkg: Identity, remove = false) {
  if (!pkg.adapter) return
  const worker = pool.get(poolKey(pkg))
  if (worker) {
    worker.retired = true
    if (!worker.pending.size) worker.stop()
  }
  if (remove) await rm(artifactPath(pkg), { force:true, maxRetries:2 }).catch(() => {})
}
export function closeTachiyomi() {
  for (const worker of pool.values()) worker.stop()
}
