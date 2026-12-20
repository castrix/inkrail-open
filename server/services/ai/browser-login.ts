import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createError } from 'h3'
import type { BrowserProvider } from '../../../shared/utils/ai-agents'
import { AgentFailure, providerFailure } from './errors'
import { hostKey } from './state'

type Session = {
  provider: BrowserProvider, state: string, verifier: string, callback: string
  status: 'waiting' | 'exchanging' | 'connected' | 'failed', value?: string, expires: number
}
const sessions = new Map<string, Session>()
const lifetime = 10 * 60_000
const googleEndpoint = 'https://oauth2.googleapis.com/token'
const googleClient = () => ({
  client_id: process.env.INKRAIL_GOOGLE_CLIENT_ID || '',
  client_secret: process.env.INKRAIL_GOOGLE_CLIENT_SECRET || ''
})
export const googleEnabled = () => !!(googleClient().client_id && googleClient().client_secret && process.env.INKRAIL_GOOGLE_PROJECT)
const nonce = () => randomBytes(32).toString('base64url')
const expired = () => createError({ statusCode: 410, statusMessage: 'Sign-in expired. Please start again.' })

export function startBrowser(provider: BrowserProvider, origin: string) {
  hostKey()
  const base = new URL(origin)
  if (base.origin !== origin || (base.protocol !== 'https:' && !['127.0.0.1','localhost','[::1]'].includes(base.hostname))) throw new AgentFailure('auth')
  if (provider === 'gemini' && !googleEnabled()) throw new AgentFailure('auth')
  if (sessions.size >= 12) throw createError({ statusCode: 429, statusMessage: 'Too many pending sign-ins. Wait a few minutes.' })
  const id = randomUUID()
  const session: Session = { provider, verifier: nonce(), state: nonce(), callback: origin + '/api/settings/ai-agents',
    status: 'waiting', expires: Date.now() + lifetime }
  const url = new URL(provider === 'openrouter' ? 'https://openrouter.ai/auth' : 'https://accounts.google.com/o/oauth2/v2/auth')
  url.searchParams.set('state', session.state)
  url.searchParams.set('code_challenge', createHash('sha256').update(session.verifier).digest('base64url'))
  url.searchParams.set('code_challenge_method', 'S256')
  if (provider === 'openrouter') {
    url.searchParams.set('callback_url', session.callback)
  } else {
    for (const [name,value] of Object.entries({
      client_id: googleClient().client_id, redirect_uri: session.callback, response_type: 'code',
      scope: 'https://www.googleapis.com/auth/cloud-platform', access_type: 'offline', prompt: 'consent'
    })) url.searchParams.set(name,value)
  }
  sessions.set(id, session)
  setTimeout(() => sessions.delete(id), lifetime).unref()
  return { id, url: url.href }
}

async function exchange(provider: BrowserProvider, body: Record<string,string>, signal?: AbortSignal) {
  const google = provider === 'gemini'
  const timeout = AbortSignal.timeout(20_000)
  try {
    const response = await fetch(google ? googleEndpoint : 'https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal,timeout]) : timeout,
      headers: { 'content-type': google ? 'application/x-www-form-urlencoded' : 'application/json' },
      body: google ? new URLSearchParams({ ...googleClient(), ...body }) : JSON.stringify(body)
    })
    if (!response.ok) throw response.status === 400 ? new AgentFailure('auth') : providerFailure('',response.status)
    return await response.json() as { key?: string, refresh_token?: string, access_token?: string, expires_in?: number }
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof AgentFailure) throw error
    throw new AgentFailure(timeout.aborted ? 'timeout' : 'network')
  }
}

// The browser only knows the ticket. The provider only knows the state.
// Neither the verifier nor a returned key is sent to the client.
export async function finishBrowser(origin: string, state: string, code: string) {
  const entry = [...sessions].find(([,s]) => s.state === state && s.callback === origin + '/api/settings/ai-agents')
  if (!entry) return false
  const [id,s] = entry
  if (s.expires <= Date.now() || s.status !== 'waiting') return false
  s.status = 'exchanging'
  try {
    if (!code || code.length > 4096) throw new AgentFailure('auth')
    const result = await exchange(s.provider,s.provider === 'openrouter' ?
      { code, code_verifier:s.verifier, code_challenge_method:'S256' } :
      { code, code_verifier:s.verifier, grant_type:'authorization_code', redirect_uri:s.callback })
    const value = s.provider === 'openrouter' ? result.key : result.refresh_token
    if (!value || typeof value !== 'string' || !/^[!-~]{8,4096}$/.test(value) || sessions.get(id) !== s) throw new AgentFailure('auth')
    s.value = value
    s.status = 'connected'
    return true
  } catch {
    s.status = 'failed'
    return false
  } finally { s.verifier = '' }
}

export function browserStatus(id: string, cancel = false) {
  const record = sessions.get(id)
  if (cancel) { sessions.delete(id); return { state:'cancelled' } }
  if (!record || record.expires <= Date.now()) throw expired()
  return { state: record.status === 'exchanging' ? 'waiting' : record.status }
}
export function browserValue(id: string, provider: string) {
  const record = sessions.get(id)
  if (!record || record.provider !== provider || record.status !== 'connected' || !record.value || record.expires <= Date.now()) throw expired()
  return record.value
}

let googleToken: { fingerprint: string, expires: number, token: string } | undefined
export async function googleAccess(refresh: string, signal?: AbortSignal) {
  if (!googleEnabled()) throw new AgentFailure('auth')
  const fingerprint = createHash('sha256').update(refresh).digest('hex')
  if (!googleToken || googleToken.fingerprint !== fingerprint || googleToken.expires <= Date.now()) {
    const res = await exchange('gemini',{ refresh_token:refresh,grant_type:'refresh_token' },signal)
    if (!res.access_token) throw new AgentFailure('auth')
    googleToken = { fingerprint, token:res.access_token, expires:Date.now() + (Math.min(res.expires_in || 3600,3600) - 90) * 1000 }
  }
  return { token:googleToken.token, project:process.env.INKRAIL_GOOGLE_PROJECT! }
}
