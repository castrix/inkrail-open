import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { basename } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { retryAfterMilliseconds } from '../utils/source-rate-limit'
import { providerFailure } from './ai/errors'

type Pending = { resolve: (value: any) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }
type Timing = { startupMs?: number, threadStartMs?: number, turnAckMs?: number, turnStartedAt?: number, firstOutputAt?: number, firstOutputKind?: string, turnCompletedAt?: number, cleanupMs?: number, threadId?: string }
class IdleTurnError extends Error {}

// A short 429 burst should hold this worker, not exhaust all its queued chapters.
function rateLimitDelay(error: unknown, retry: number) {
  if (!(error instanceof Error) || !/\b(?:429\s+too many requests|(?:last status|http|status code)[:\s]+429)\b/i.test(error.message)) return 0
  if (/insufficient[_ ]quota|usage limit|billing|quota exceeded/i.test(error.message)) return 0
  const hint = error.message.match(/\bretry-after:\s*([^\r\n]+)/i)?.[1]
  const backoff = 30_000 * 2 ** retry + Math.floor(Math.random() * 3000)
  return Math.max(backoff, hint ? retryAfterMilliseconds(hint.trim()) : 0)
}

type Active = { onProgress: () => void, threadId: string, turnId?: string, text: string, tokens?: number, timing: Timing, resolve: (text: string) => void, reject: (error: Error) => void }
export interface CodexRunOptions {
  cwd: string
  prompt: string
  model?: string
  effort?: string
  idleTimeoutMs?: number
  outputSchema?: unknown
  referenceImage?: string | null
  reviewImages?: string[]
  sandbox?: 'read-only' | 'workspace-write'
  signal?: AbortSignal
  // Inkrail Router can immediately use another provider for this request.
  allowFallback?: boolean
  checkAccount?: boolean
}

// One instance per Node worker. Calls are serialized; every call starts a new thread.
export class CodexAppServer {
  private child?: ChildProcessWithoutNullStreams
  private ready?: Promise<void>
  private sequence = 0
  private pending = new Map<number, Pending>()
  private active?: Active
  private queue: Promise<unknown> = Promise.resolve()
  private stderr = ''
  private retryAt = 0
  private cooldown?: AbortController
  private loginFinished?: (id: string, success: boolean) => void

  constructor(private options: { executable?: string, args?: string[], requestTimeoutMs?: number, turnTimeoutMs?: number,
    cwd?:string, env?:NodeJS.ProcessEnv, ori?:boolean } = {}) {}

  get pid() { return this.child?.pid }

  async signedIn() {
    await this.start()
    const result = await this.request('account/read', { refreshToken: false })
    return !!result.account || result.requiresOpenaiAuth === false
  }

  async rateLimits() {
    await this.start()
    return this.request('account/rateLimits/read', {})
  }

  async models(): Promise<{ id: string, displayName: string }[]> {
    await this.start()
    const result = await this.request('model/list', { limit: 100 })
    return result.data
  }

  async startLogin(finished: (id: string, success: boolean) => void) {
    await this.start()
    this.loginFinished = finished
    return this.request('account/login/start', { type: 'chatgptDeviceCode' })
  }

  async cancelLogin(loginId: string) {
    if (this.child) await this.request('account/login/cancel', { loginId })
  }

  start(): Promise<void> {
    if (this.ready) return this.ready
    const child = spawn(this.options.executable || process.env.CODEX_EXECUTABLE || (process.platform === 'win32' ? 'codex.exe' : 'codex'),
      this.options.args || ['app-server', '--listen', 'stdio://', '-c', 'memories.use_memories=false', '-c', 'memories.generate_memories=false'],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, cwd:this.options.cwd, env:this.options.env })
    this.child = child
    this.stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => { this.stderr = (this.stderr + chunk).slice(-4000) })
    const lines = createInterface({ input: child.stdout })
    lines.on('line', line => {
      if (this.child !== child) return
      try { this.receive(JSON.parse(line)) } catch {
        if (this.options.ori) {
          const reason = providerFailure(this.stderr)
          this.fail(reason.issue==='request' ? new Error('Ori app-server is not connected') : reason)
        } else this.fail(new Error('Invalid JSON from Codex app-server'))
      }
    })
    child.on('error', error => { if (this.child === child) this.fail(error) })
    child.stdin.on('error', error => { if (this.child === child) this.fail(error) })
    child.on('close', code => {
      lines.close()
      if (this.child === child) this.fail(new Error(`Codex app-server exited with ${code}: ${this.stderr.slice(-1200)}`))
    })
    this.ready = this.request('initialize', { clientInfo: { name: 'inkrail_worker', version: '1.0.0' }, capabilities: null })
      .then(() => { this.send({ method: 'initialized' }) })
      .catch(error => { if (this.child === child) this.fail(error); throw error })
    return this.ready
  }

  private send(message: unknown) {
    if (!this.child || this.child.stdin.destroyed) throw new Error('Codex app-server is not connected')
    this.child.stdin.write(JSON.stringify(message) + '\n')
  }

  private request(method: string, params: unknown): Promise<any> {
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error(`Codex app-server timed out: ${method}`)), this.options.requestTimeoutMs ?? 60_000)
      this.pending.set(id, { resolve, reject, timer })
      try { this.send({ id, method, params }) } catch (error) { this.fail(error as Error) }
    })
  }

  private receive(message: any) {
    if (message.method && message.id !== undefined) {
      // This unattended worker cannot answer interactive tool/approval requests.
      this.send({ id: message.id, error: { code: -32601, message: 'Interactive requests are unsupported by Inkrail workers' } })
      if (this.active) this.fail(new Error(`Codex requested unsupported interaction: ${message.method}`))
      return
    }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      message.error ? pending.reject(new Error(message.error.message || 'Codex request failed')) : pending.resolve(message.result)
      return
    }
    const params = message.params
    if (message.method === 'account/login/completed') {
      this.loginFinished?.(params.loginId, params.success === true)
      return
    }
    const active = this.active
    if (!active || params?.threadId !== active.threadId) return
    const modelOutput = ['item/agentMessage/delta', 'item/reasoning/textDelta', 'item/reasoning/summaryTextDelta'].includes(message.method)
      || (['item/started', 'item/completed'].includes(message.method) && ['agentMessage', 'reasoning', 'commandExecution', 'mcpToolCall', 'fileChange', 'webSearch', 'imageGeneration'].includes(params.item?.type))
    if (modelOutput) active.onProgress()
    if (modelOutput && active.timing.firstOutputAt === undefined) {
      active.timing.firstOutputAt = performance.now()
      active.timing.firstOutputKind = params.item?.type || message.method
    }
    if (message.method === 'turn/started') active.turnId = params.turn.id
    if (message.method === 'thread/tokenUsage/updated' && (!active.turnId || active.turnId === params.turnId)) {
      const total = params.tokenUsage?.total?.totalTokens
      if (Number.isSafeInteger(total) && total >= 0) active.tokens = total
    }
    if (message.method === 'item/completed' && params.item?.type === 'agentMessage' && params.item.phase !== 'commentary') active.text = params.item.text
    if (message.method === 'turn/completed') {
      if (active.turnId && params.turn.id !== active.turnId) return
      active.timing.turnCompletedAt = performance.now()
      if (params.turn.status === 'completed') active.resolve(active.text)
      else {
        const error = params.turn.error
        const reason = error?.codexErrorInfo
        const code = typeof reason === 'string' ? reason : Object.keys(reason || {})[0]
        active.reject(new Error([code, error?.message || 'Codex turn ' + params.turn.status].filter(Boolean).join(' ')))
      }
    }
  }

  private fail(error: Error) {
    const child = this.child
    this.child = undefined
    this.ready = undefined
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error) }
    this.pending.clear()
    this.active?.reject(error)
    this.active = undefined
    if (child) {
      child.stdin.end()
      // Terminate only this client's process tree, including any running tool.
      if (child.pid && child.exitCode === null) {
        if (process.platform === 'win32') {
          const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
          killer.on('error', () => { child.kill() })
        } else child.kill('SIGTERM')
      }
    }
  }

  close() {
    this.cooldown?.abort()
    this.fail(new Error('Codex worker stopped'))
  }

  private async waitForCooldown(signal?: AbortSignal) {
    const remaining = this.retryAt - Date.now()
    if (remaining <= 0) return
    const controller = this.cooldown = new AbortController()
    try {
      await wait(remaining, undefined, { signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal })
    } finally {
      this.cooldown = undefined
    }
  }

  run(options: CodexRunOptions): Promise<{ text: string, threadId: string, pid: number | undefined, model?: string, tokens?: number }> {
    const queuedAt = performance.now()
    const result = this.queue.then(async () => {
      const startedAt = performance.now()
      let status = 'failed'
      let threadId: string | undefined
      let timing: Timing = {}
      let idleRetried = false
      let rateRetries = 0
      try {
        for (;;) {
          if (options.allowFallback && this.retryAt > Date.now()) throw new Error('Codex rate limit cooldown')
          await this.waitForCooldown(options.signal)
          timing = {}
          try {
            const result = await this.runFresh(options, timing)
            threadId = result.threadId
            status = 'completed'
            return result
          } catch (error) {
            // A later device sign-in runs in the host process. Reload the
            // account from disk on this worker's next attempt.
            if (options.checkAccount && providerFailure(error).issue === 'auth') this.close()
            if (options.signal?.aborted || options.allowFallback) throw error
            if (error instanceof IdleTurnError && !idleRetried) {
              idleRetried = true
              console.warn('[codex] Retrying stalled job', basename(options.cwd))
              continue
            }
            // Only repeat read-only, structured requests rejected before any model activity.
            if (!options.outputSchema || options.sandbox === 'workspace-write' || timing.firstOutputAt !== undefined) throw error
            const delay = rateLimitDelay(error, rateRetries)
            if (!delay || delay > 2_147_483_647) throw error
            this.retryAt = Date.now() + delay
            if (rateRetries >= 2) throw error
            rateRetries++
            console.warn('[codex] Rate limited, retrying after cooldown', { jobId: basename(options.cwd), delay, rateRetries })
          }
        }
      } finally {
        if (options.signal?.aborted) status = 'cancelled'
        const durationMs = Math.round(performance.now() - startedAt)
        console.log('[codex timing]', JSON.stringify({
          timestamp: new Date().toISOString(), jobId: basename(options.cwd), threadId: threadId || timing.threadId,
          status, rateRetries, durationMs, durationSeconds: Number((durationMs / 1000).toFixed(3)),
          queueWaitMs: Math.round(startedAt - queuedAt), workerPid: process.pid,
          phases: {
            startupMs: timing.startupMs ?? null, threadStartMs: timing.threadStartMs ?? null,
            turnAckMs: timing.turnAckMs ?? null,
            firstOutputMs: timing.firstOutputAt !== undefined && timing.turnStartedAt !== undefined ? Math.round(timing.firstOutputAt - timing.turnStartedAt) : null,
            firstOutputKind: timing.firstOutputKind || null,
            afterFirstOutputMs: timing.turnCompletedAt !== undefined && timing.firstOutputAt !== undefined ? Math.round(timing.turnCompletedAt - timing.firstOutputAt) : null,
            turnMs: timing.turnCompletedAt !== undefined && timing.turnStartedAt !== undefined ? Math.round(timing.turnCompletedAt - timing.turnStartedAt) : null,
            cleanupMs: timing.cleanupMs ?? null
          }
        }))
      }
    })
    this.queue = result.catch(() => undefined)
    return result
  }

  private async runFresh(options: CodexRunOptions, timing: Timing) {
    options.signal?.throwIfAborted()
    const startupAt = performance.now()
    await this.start()
    timing.startupMs = Math.round(performance.now() - startupAt)
    if (options.checkAccount && !await this.signedIn()) throw new Error('Codex is not signed in')
    options.signal?.throwIfAborted()
    const threadStartedAt = performance.now()
    const { thread, model, modelProvider } = await this.request('thread/start', {
      cwd: options.cwd, ephemeral: true, approvalPolicy: 'never', sandbox: options.sandbox || 'read-only',
      ...(options.model ? { model: options.model } : {}),
      config: { 'memories.use_memories': false, 'memories.generate_memories': false,
        ...(this.options.ori ? { 'features.shell_tool':false, 'web_search':'disabled', 'mcp_servers':{} } : {}) }
    })
    if (this.options.ori && !/openrouter|^ori(?:$|[-_])/i.test(thread?.modelProvider || modelProvider || '')) {
      this.close()
      throw new Error('Ori model provider unavailable')
    }
    timing.threadStartMs = Math.round(performance.now() - threadStartedAt)
    timing.threadId = thread.id
    const pid = this.pid
    let timer: ReturnType<typeof setTimeout> | undefined
    let idleTimer: ReturnType<typeof setTimeout> | undefined
    const onProgress = () => {
      if (!options.idleTimeoutMs) return
      if (idleTimer) idleTimer.refresh()
      else idleTimer = setTimeout(() => this.fail(new IdleTurnError('Codex turn stopped producing output')), options.idleTimeoutMs)
    }
    let abortTimer: ReturnType<typeof setTimeout> | undefined
    let interrupting = false
    const interrupt = () => {
      if (!this.active?.turnId || interrupting) return
      interrupting = true
      abortTimer = setTimeout(() => this.fail(new Error('Codex cancellation timed out')), 10_000)
      void this.request('turn/interrupt', { threadId: thread.id, turnId: this.active.turnId })
        .catch(error => this.fail(error))
    }
    try {
      options.signal?.throwIfAborted()
      const completion = new Promise<string>((resolve, reject) => {
        this.active = { onProgress, threadId: thread.id, text: '', timing, resolve, reject }
      })
      // Attach immediately, including while turn/start is waiting for its response.
      void completion.catch(() => undefined)
      timer = setTimeout(() => this.fail(new Error('Codex turn timed out')), this.options.turnTimeoutMs ?? 30 * 60_000)
      options.signal?.addEventListener('abort', interrupt, { once: true })
      timing.turnStartedAt = performance.now()
      const result = await this.request('turn/start', {
        threadId: thread.id,
        input: [{ type: 'text', text: options.prompt },
          ...(options.referenceImage ? [{ type: 'localImage', path: options.referenceImage }] : []),
          ...(options.reviewImages || []).map(path=>({type:'localImage',path}))],
        ...(options.effort ? { effort: options.effort } : {}),
        ...(options.outputSchema ? { outputSchema: options.outputSchema } : {})
      })
      timing.turnAckMs = Math.round(performance.now() - timing.turnStartedAt)
      if (this.active) this.active.turnId = result.turn.id
      onProgress()
      if (options.signal?.aborted) interrupt()
      const text = await completion
      options.signal?.throwIfAborted()
      return { text, threadId: thread.id, pid, model: model || options.model, tokens:this.active?.tokens }
    } finally {
      const cleanupAt = performance.now()
      clearTimeout(timer)
      clearTimeout(abortTimer)
      clearTimeout(idleTimer)
      options.signal?.removeEventListener('abort', interrupt)
      this.active = undefined
      if (this.child) {
        // Ephemeral threads aren't saved; release the subscription after each call.
        await this.request('thread/unsubscribe', { threadId: thread.id }).catch(error => this.fail(error))
      }
      timing.cleanupMs = Math.round(performance.now() - cleanupAt)
    }
  }
}

export const codexWorker = new CodexAppServer()
