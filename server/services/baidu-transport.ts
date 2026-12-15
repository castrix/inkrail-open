import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'

type Command = { op: 'account' | 'links' | 'mkdir' | 'upload' | 'range', offset?: number, length?: number, account?: string, remote?: string, local?: string }
type Reply = { id: number, account?: string, links?: string[], data?: string, size?: number, error?: string }
type Waiting = { resolve: (value: Reply) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }

export class BaiduError extends Error {
  constructor(readonly kind: string) {
    const code = kind.startsWith('remote:') ? Number(kind.slice(7)) : 0
    super(kind === 'login' || [-6, 31045, 31064].includes(code) ? 'Sign in to Baidu Netdisk again.'
      : kind === 'account' ? 'Baidu account changed. Retry the transfer.'
      : kind === 'changed' ? 'File changed during upload.'
      : kind === 'integrity' ? 'Baidu did not confirm the upload.'
      : kind === 'unavailable' ? 'Could not start the Inkrail Baidu adapter.'
      : kind === 'timeout' ? 'Baidu transfer timed out.'
      : code ? `Baidu returned code ${code}.` : 'Baidu transfer failed.')
  }
}

// A persistent child owns authentication and TLS sockets. Its wire format is
// intentionally tiny. Never log stdin/stdout, signed links or provider errors.
export class BaiduTransport {
  private child?: ChildProcessWithoutNullStreams
  private sequence = 0
  private pending = new Map<number, Waiting>()
  private idle?: ReturnType<typeof setTimeout>

  constructor(private binary: string) {}

  private connection() {
    if (this.child) return this.child
    const child = spawn(this.binary, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child = child
    child.stderr.resume()
    const lost = () => {
      if (this.child !== child) return
      this.child = undefined
      for (const request of this.pending.values()) {
        clearTimeout(request.timer)
        request.reject(new BaiduError('unavailable'))
      }
      this.pending.clear()
      child.stdin.destroy()
      if (!child.killed && child.exitCode === null) child.kill()
    }
    child.once('error', lost)
    child.once('close', lost)
    child.stdin.on('error', lost)
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    lines.on('line', line => {
      if (child !== this.child) return
      let reply: Reply
      try { reply = JSON.parse(line) } catch { return lost() }
      const current = this.pending.get(reply?.id)
      if (!current) return
      clearTimeout(current.timer)
      this.pending.delete(reply.id)
      if (reply.error) {
        const kind = /^(?:login|legacy|account|invalid|changed|integrity|remote:-?\d{1,9})$/.test(reply.error) ? reply.error : 'network'
        current.reject(new BaiduError(kind))
      } else current.resolve(reply)
      if (this.pending.size === 0) this.release(child)
    })
    return child
  }

  private release(child: ChildProcessWithoutNullStreams) {
    // An idle transport should neither hold a one-shot backup script open nor
    // keep a Go process resident forever after the reader has been closed.
    child.unref()
    for (const pipe of child.stdio) (pipe as { unref?: () => void }).unref?.()
    clearTimeout(this.idle)
    this.idle = setTimeout(() => {
      if (child === this.child && this.pending.size === 0) {
        this.child = undefined
        child.stdin.end()
      }
    }, 120_000)
    this.idle.unref()
  }

  async call(command: Command, timeout = 25000) {
    const child = this.connection()
    clearTimeout(this.idle)
    child.ref()
    for (const pipe of child.stdio) (pipe as { ref?: () => void }).ref?.()
    return new Promise<Reply>((resolve, reject) => {
      const id = ++this.sequence
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new BaiduError('timeout'))
        if (!this.pending.size && child === this.child) this.release(child)
      }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      child.stdin.write(JSON.stringify({ ...command, id }) + '\n')
    })
  }
}

const installation = resolve('work/baidu-transfer', process.platform === 'win32' ? 'inkrail-baidu.exe' : 'inkrail-baidu')
const installed = existsSync(installation) ? installation : undefined
let active: { path: string, transport: BaiduTransport } | undefined
export function baiduTransport() {
  const location = process.env.INKRAIL_BAIDU_ADAPTER || installed
  if (!location || location === 'off') return
  const path = resolve(location)
  if (active?.path !== path) active = { path, transport: new BaiduTransport(path) }
  return active.transport
}
