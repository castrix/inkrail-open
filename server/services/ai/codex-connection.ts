import { createError } from 'h3'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodexAppServer } from '../codex-app-server'
import type { AgentModel, AgentSettings, DeviceLogin } from '../../../shared/utils/ai-agents'
import { AgentFailure, providerFailure } from './errors'
import { modelId } from './catalog'

type Account = AgentSettings['codex']
const client = () => new CodexAppServer({ requestTimeoutMs: 15_000, turnTimeoutMs: 60_000 })
let cached: { until: number, state: Promise<Account> } | undefined

// Use a separate client. Checking settings must not interrupt a worker turn,
// change its account or return the CLI account object to the browser.
export function codexAccount(refresh = false): Promise<Account> {
  if (!refresh && cached && cached.until > Date.now()) return cached.state
  const cli = client()
  const state = cli.signedIn().then((ok): Account => ok ? 'connected' : 'signed-out')
    .catch((): Account => 'unavailable').finally(() => cli.close())
  cached = { until: Date.now() + 60_000, state }
  return state
}

export async function codexModels(): Promise<AgentModel[]> {
  const cli = client()
  try {
    if (!await cli.signedIn()) throw new AgentFailure('auth')
    const models = await cli.models().catch(() => [])
    return [
      { id: '', name: 'Host default · ' + (process.env.CODEX_TRANSLATION_MODEL || 'Codex CLI'), task: 'text', cost: 'account' },
      ...models.filter(row => modelId.safeParse(row.id).success).map(row => ({
        id: row.id, name: row.displayName || row.id, task: 'text' as const, cost: 'account' as const
      })),
      { id: 'codex-default', name: 'Codex image generation', task: 'image', cost: 'account' }
    ]
  } finally { cli.close() }
}

export async function probeCodex(model: string, prompt: string, outputSchema: object) {
  const cli = client()
  const cwd = await mkdtemp(join(tmpdir(), 'inkrail-ai-check-'))
  try {
    const result = await cli.run({ cwd, prompt, outputSchema, model: model || process.env.CODEX_TRANSLATION_MODEL,
      effort: process.env.CODEX_TRANSLATION_REASONING_EFFORT || 'low', allowFallback: true, checkAccount: true })
    return result.text
  } catch (error) { throw providerFailure(error) }
  finally {
    cli.close()
    await rm(cwd, { recursive: true, force: true }).catch(() => {})
  }
}

type Pending = {
  id: string, cli: CodexAppServer, loginId?: string, state: 'waiting' | 'connected' | 'failed',
  expires: ReturnType<typeof setTimeout>
}
let login: Pending | undefined

export function closeLogin() {
  if (!login) return
  clearTimeout(login.expires)
  login.cli.close()
  login = undefined
}

export async function startDeviceLogin(): Promise<DeviceLogin> {
  if (login?.state === 'waiting') throw createError({ statusCode: 409, statusMessage: 'A sign-in is already open on this host. Finish it or wait for it to expire.' })
  closeLogin()
  const cli = client()
  const pending: Pending = { id: randomUUID(), cli, state: 'waiting', expires: setTimeout(closeLogin, 10 * 60_000).unref() }
  login = pending
  try {
    if (await cli.signedIn()) throw createError({ statusCode: 409, statusMessage: 'Codex is already signed in. Refresh to use this account.' })
    const result = await cli.startLogin((id, success) => {
      if (pending !== login || (pending.loginId && pending.loginId !== id)) return
      pending.state = success ? 'connected' : 'failed'
      cached = undefined
    })
    if (result.type !== 'chatgptDeviceCode' || !result.loginId || !result.userCode ||
        new URL(result.verificationUrl).origin !== 'https://auth.openai.com') throw new AgentFailure('auth')
    pending.loginId = result.loginId
    return { id: pending.id, url: result.verificationUrl, code: result.userCode }
  } catch (error) {
    if (pending === login) closeLogin()
    if (error instanceof Error && 'statusCode' in error) throw error
    throw createError({ statusCode: 503, statusMessage: 'Device sign-in unavailable. Run codex login on the host, then refresh.' })
  }
}

export async function deviceLoginStatus(id: string, cancel: boolean) {
  const pending = login
  if (!pending || pending.id !== id) throw createError({ statusCode: 410, statusMessage: 'Sign-in expired. Start again.' })
  if (cancel && pending.loginId && pending.state === 'waiting') {
    await pending.cli.cancelLogin(pending.loginId).catch(() => {})
    pending.state = 'failed'
  }
  if (pending.state !== 'waiting' && login === pending) closeLogin()
  return { state: pending.state }
}
