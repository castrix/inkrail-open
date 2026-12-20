import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolve } from 'node:path'
import { CodexAppServer } from '../server/services/codex-app-server'

const delay = vi.hoisted(() => vi.fn())
vi.mock('node:timers/promises', async importOriginal => ({
  ...await importOriginal<typeof import('node:timers/promises')>(), setTimeout: delay
}))

const clients: CodexAppServer[] = []
function client(timeouts = {}) {
  const value = new CodexAppServer({ executable: process.execPath, args: [resolve('tests/fixtures/codex-app-server.mjs')], requestTimeoutMs: 2000, ...timeouts })
  clients.push(value)
  return value
}
afterEach(() => { for (const value of clients.splice(0)) value.close() })
const run = (value: CodexAppServer, prompt: string, extra = {}) => value.run({ cwd: process.cwd(), prompt, ...extra })

describe('persistent Codex worker', () => {
  it('checks the host account, lists models and receives device login completion', async () => {
    const value = client()
    expect(await value.signedIn()).toBe(true)
    expect(await value.models()).toEqual([{ id: 'fixture', displayName: 'Test' }])
    const notice = vi.fn()
    expect(await value.startLogin(notice)).toMatchObject({ type: 'chatgptDeviceCode', userCode: 'TEST-ONLY' })
    await vi.waitFor(() => expect(notice).toHaveBeenCalledWith('test-login', true))
  })
  it('separates first model activity from acknowledgement and subsequent generation', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await run(client(), 'timed')
      const timing = JSON.parse(log.mock.calls.find(call => call[0] === '[codex timing]')![1])
      expect(timing.phases.firstOutputKind).toBe('item/reasoning/textDelta')
      expect(timing.phases.firstOutputMs).toBeGreaterThanOrEqual(30)
      expect(timing.phases.afterFirstOutputMs).toBeGreaterThanOrEqual(30)
      expect(timing.phases.turnMs).toBeGreaterThanOrEqual(60)
      expect(timing.phases.cleanupMs).toBeGreaterThanOrEqual(0)
    } finally { log.mockRestore() }
  })
  it('serializes calls with distinct ephemeral threads in the same process and preserves output settings', async () => {
    const value = client()
    const [a, b] = await Promise.all([run(value, 'first', { model: 'configured-model', effort: 'low', outputSchema: { type: 'object' } }), run(value, 'second')])
    expect(a.pid).toBe(b.pid)
    expect(a.threadId).not.toBe(b.threadId)
    const output = JSON.parse(a.text)
    expect(output.settings).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'never', model: 'configured-model', ephemeral: true })
    expect(output.turn).toMatchObject({ effort: 'low', outputSchema: { type: 'object' } })
    expect(JSON.parse(b.text).prompt).toBe('second')
  })
  it('interrupts a turn while retaining the process for the next job', async () => {
    const value = client()
    await value.start()
    const pid = value.pid
    const controller = new AbortController()
    const pending = run(value, 'wait', { signal: controller.signal })
    const rejected = expect(pending).rejects.toThrow()
    setTimeout(() => controller.abort(), 100)
    await rejected
    expect((await run(value, 'next')).pid).toBe(pid)
  })
  it('does not start work for an already cancelled job', async () => {
    const value = client()
    await expect(run(value, 'first', { signal: AbortSignal.abort() })).rejects.toThrow()
    expect(value.pid).toBeUndefined()
  })
  it('rejects a crashed job and launches a replacement process for the next job', async () => {
    const value = client()
    await value.start()
    const pid = value.pid
    await expect(run(value, 'crash')).rejects.toThrow('exited')
    expect((await run(value, 'next')).pid).not.toBe(pid)
  })
  it('rejects failed turns without poisoning the queue', async () => {
    const value = client()
    await expect(run(value, 'fail')).rejects.toThrow('fixture failure')
    expect(JSON.parse((await run(value, 'next')).text).prompt).toBe('next')
  })
  it('bounds unresponsive RPCs and recovers', async () => {
    const value = client({ requestTimeoutMs: 300 })
    await expect(run(value, 'hang-rpc')).rejects.toThrow('timed out')
    expect(JSON.parse((await run(value, 'next')).text).prompt).toBe('next')
  })
  it('retries an idle translation once and releases the worker after a second stall', async () => {
    const value = client()
    const retry = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await expect(run(value, 'wait', { idleTimeoutMs: 100 })).rejects.toThrow('stopped producing output')
      expect(retry).toHaveBeenCalledTimes(1)
      expect(JSON.parse((await run(value, 'next')).text).prompt).toBe('next')
    } finally { retry.mockRestore() }
  })
  describe('agent rate limits', () => {
    const structured = { outputSchema: { type: 'object' } }
    function simulateTime() {
      vi.useFakeTimers({ toFake: ['Date'] })
      delay.mockImplementation(async (ms: number) => { vi.setSystemTime(Date.now() + ms) })
    }
    afterEach(() => { vi.useRealTimers(); delay.mockReset() })
    it('yields immediately to the router when another eligible provider exists', async () => {
      simulateTime()
      const value = client()
      await expect(run(value, 'limit-forever', { ...structured, checkAccount: true, allowFallback: true })).rejects.toThrow('429')
      expect(delay).not.toHaveBeenCalled()
      expect((await run(value, 'next', structured)).threadId).toBe('thread-2')
    })
    it('backs off a rejected scan, respects Retry-After and keeps the next job in order', async () => {
      simulateTime()
      const value = client()
      const [scan, next] = await Promise.all([run(value, 'limit-twice', structured), run(value, 'next', structured)])
      expect(scan.threadId).toBe('thread-3')
      expect(next.threadId).toBe('thread-4')
      expect(delay).toHaveBeenCalledTimes(2)
      expect(delay.mock.calls[0][0]).toBeGreaterThanOrEqual(30_000)
      expect(delay.mock.calls[1][0]).toBe(90_000)
    })
    it('stops after two retries and cools down before accepting the next batch', async () => {
      simulateTime()
      const value = client()
      await expect(run(value, 'limit-forever', structured)).rejects.toThrow('429 Too Many Requests')
      expect(delay).toHaveBeenCalledTimes(2)
      expect((await run(value, 'next', structured)).threadId).toBe('thread-4')
      expect(delay.mock.calls[2][0]).toBeGreaterThanOrEqual(120_000)
    })
    it('allows cancellation during a cooldown without losing the cooldown for the next job', async () => {
      simulateTime()
      const value = client()
      const controller = new AbortController()
      delay.mockImplementationOnce(async (_ms, _value, { signal }) => {
        controller.abort()
        signal.throwIfAborted()
      })
      await expect(run(value, 'limit-forever', { ...structured, signal: controller.signal })).rejects.toThrow(/abort/i)
      expect((await run(value, 'next', structured)).threadId).toBe('thread-2')
      expect(delay.mock.calls[1][0]).toBeGreaterThanOrEqual(30_000)
    })
    it('does not relaunch a closed worker while it is cooling down', async () => {
      simulateTime()
      const value = client()
      delay.mockImplementationOnce(async (_ms, _value, { signal }) => {
        value.close()
        signal.throwIfAborted()
      })
      await expect(run(value, 'limit-forever', structured)).rejects.toThrow(/abort/i)
      expect(value.pid).toBeUndefined()
      expect(delay).toHaveBeenCalledTimes(1)
    })
    it('never repeats a partially generated turn, a writing job, or a depleted quota', async () => {
      simulateTime()
      const value = client()
      await expect(run(value, 'limit-late', structured)).rejects.toThrow('429')
      await expect(run(value, 'limit-forever', { ...structured, sandbox: 'workspace-write' })).rejects.toThrow('429')
      await expect(run(value, 'limit-quota', structured)).rejects.toThrow('429')
      expect((await run(value, 'next', structured)).threadId).toBe('thread-4')
      expect(delay).not.toHaveBeenCalled()
    })
  })
  it('bounds stalled turns and preserves image input and sandbox mode', async () => {
    const value = client({ turnTimeoutMs: 200 })
    await expect(run(value, 'wait')).rejects.toThrow('turn timed out')
    const result = JSON.parse((await run(value, 'image', { sandbox: 'workspace-write', referenceImage: 'reference.png' })).text)
    expect(result.settings.sandbox).toBe('workspace-write')
    expect(result.turn.input[1]).toEqual({ type: 'localImage', path: 'reference.png' })
  })
})
