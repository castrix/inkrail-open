import { createError } from 'h3'
import { z } from 'zod'
import { agentProviders, type AgentAction, type AgentSelection, type AgentSettings, type ConnectionMethod } from '../../../shared/utils/ai-agents'
import { apiModels, modelId } from './catalog'
import { codexAccount, codexModels, deviceLoginStatus, probeCodex, startDeviceLogin } from './codex-connection'
import { configured, hostKey, providerKey, routerState, saveProvider, updatePlan } from './state'
import { startBrowser, browserStatus, browserValue, googleEnabled, googleAccess } from './browser-login'
import { freeText, hasOpenCode } from './opencode'
import { apiText } from './remote'
import { AgentFailure } from './errors'
import { clientProvider, nativeClient, nativeClients } from '../../../shared/utils/ai-agents'
import { cliModels, probeClient } from './cli-worker'
import { cliLoginStatus, hostSessions, startCliLogin, submitCliCode } from './cli-login'

const provider = z.enum(agentProviders)
const selection = { provider, key: z.string().trim().regex(/^[!-~]{8,4096}$/).optional(), ticket: z.uuid().optional(), free: z.literal(true).optional(), client:z.enum(nativeClients).optional() }
const revision = z.number().int().nonnegative().safe()
const chosen = z.union([z.literal(''), modelId])
export const agentAction = z.discriminatedUnion('action', [
  z.strictObject({ action:z.literal('start-cli'),client:z.enum(['agy','ori']) }),
  z.strictObject({ action:z.literal('check-cli'),id:z.uuid() }),
  z.strictObject({ action:z.literal('cancel-cli'),id:z.uuid() }),
  z.strictObject({ action:z.literal('submit-cli'),id:z.uuid(),code:z.string().trim().regex(/^[!-~]{4,2048}$/) }),
  z.strictObject({ action: z.literal('authorize'), provider: z.enum(['gemini','openrouter']) }),
  z.strictObject({ action: z.literal('check-browser'), id: z.uuid() }),
  z.strictObject({ action: z.literal('cancel-browser'), id: z.uuid() }),
  z.strictObject({ action: z.literal('models'), ...selection }),
  z.strictObject({ action: z.literal('connect'), ...selection, revision, model: chosen, imageModel: chosen, allowMetered: z.boolean() }),
  z.strictObject({ action: z.literal('disconnect'), provider: provider.exclude(['codex']), revision }),
  z.strictObject({ action: z.literal('toggle'), provider, enabled: z.boolean(), revision }),
  z.strictObject({ action: z.literal('order'), providers: z.array(provider).length(agentProviders.length)
    .refine(ids => new Set(ids).size === agentProviders.length), revision }),
  z.strictObject({ action: z.literal('login') }),
  z.strictObject({ action: z.literal('check-login'), id: z.uuid() }),
  z.strictObject({ action: z.literal('cancel-login'), id: z.uuid() })
])

export async function agentSettings(secure: boolean, refresh = false): Promise<AgentSettings> {
  const [codex,sessions] = await Promise.all([codexAccount(refresh),hostSessions(refresh)])
  const { revision, providers, recent } = routerState(true)
  return {
    revision, secure, codex, recent, sessions,
    googleLogin: googleEnabled(), openCodeCli: hasOpenCode(),
    workers: process.env.INKRAIL_ENABLE_TRANSLATION === 'true' && process.env.INKRAIL_DOWNLOAD_WORKERS_ONLY !== 'true' &&
      process.env.INKRAIL_DISABLE_BACKGROUND_JOBS !== 'true',
    codexDefault: process.env.CODEX_TRANSLATION_MODEL || 'Host default',
    // Explicit projection. Never serialize a stored profile or even a partial key.
    providers: providers.map(p => ({
      id: p.id, model: p.model, imageModel: p.imageModel, cost: p.cost, enabled: p.enabled, holds: p.holds,
      method: p.method || (p.id === 'codex' ? 'cli' : 'key'),
      connected: p.id === 'codex' ? codex === 'connected' : configured(p)
    }))
  }
}

async function choices({ provider, key, ticket, free, client }: AgentSelection) {
  if ([key,ticket,free,client].filter(Boolean).length > 1 || (free && provider !== 'opencode') ||
    (client && clientProvider[client]!==provider)) throw new AgentFailure('auth')
  if (provider === 'codex') {
    if (key || ticket) throw new AgentFailure('auth')
    return { key: '', credential: '', method: 'cli' as const, models: await codexModels() }
  }
  const saved = routerState().providers.find(p => p.id === provider)!
  const method: ConnectionMethod = client || (ticket ? 'browser' : key ? 'key' : free ? 'free' : saved.method || 'key')
  if (nativeClient(method)) {
    if (clientProvider[method]!==provider) throw new AgentFailure('auth')
    return {key:'',credential:'',method,models:await cliModels(method)}
  }
  if (method === 'free') {
    if (provider !== 'opencode' || !hasOpenCode()) throw new AgentFailure('model')
    return { key:'',credential:'',method,models:await apiModels(provider,'',true) }
  }
  const value = ticket ? browserValue(ticket,provider) : key || providerKey(saved)
  if (!value) throw createError({ statusCode: 400, statusMessage: 'Enter a provider API key first.' })
  const credential = provider === 'gemini' && method === 'browser' ? await googleAccess(value) : value
  return { key: value, credential, method, models: await apiModels(provider, credential) }
}

const probe = {
  type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false
}
const prompt = 'Return exactly {"ok":true} as JSON. This is a connection test. Do not use any tools.'

export async function changeAgents(change: AgentAction, secure: boolean, origin?: string) {
  if (!secure && ('key' in change && change.key || 'ticket' in change && change.ticket || 'free' in change && change.free ||
    'client' in change && change.client || change.action.endsWith('-cli') ||
    ['authorize','check-browser','cancel-browser','login','check-login','cancel-login'].includes(change.action))) {
    throw createError({ statusCode: 403, statusMessage: 'Connect on localhost or open Inkrail over HTTPS.' })
  }
  if ('revision' in change && change.revision !== routerState().revision) {
    throw createError({ statusCode: 409, statusMessage: 'Settings changed elsewhere. Refresh and try again.' })
  }
  switch (change.action) {
    case 'start-cli': return startCliLogin(change.client)
    case 'check-cli':
    case 'cancel-cli': return cliLoginStatus(change.id,change.action==='cancel-cli')
    case 'submit-cli': return submitCliCode(change.id,change.code)
    case 'authorize':
      if (!origin) throw new AgentFailure('auth')
      return startBrowser(change.provider,origin)
    case 'check-browser':
    case 'cancel-browser': return browserStatus(change.id,change.action === 'cancel-browser')
    case 'login': return startDeviceLogin()
    case 'check-login':
    case 'cancel-login': return deviceLoginStatus(change.id, change.action === 'cancel-login')
    case 'models': return { models: (await choices(change)).models }
    case 'connect': {
      const { models, key, credential, method } = await choices(change)
      if (key) hostKey()
      const model = models.find(m => m.id === change.model && m.task === 'text')
      if (!model || (change.imageModel && !models.some(m => m.id === change.imageModel && m.task === 'image'))) {
        throw createError({ statusCode: 400, statusMessage: 'That model is no longer available. Reload the model list.' })
      }
      if (change.provider !== 'codex' && !change.allowMetered && (model.cost !== 'free' || change.imageModel)) {
        throw createError({ statusCode: 400, statusMessage: 'Confirm potential charges for these models first.' })
      }
      const signal = AbortSignal.timeout(60_000)
      const text = change.provider === 'codex' ? await probeCodex(model.id, prompt, probe) :
        nativeClient(method) ? await probeClient(method,model,prompt,probe,signal) :
        method === 'free' ? (await freeText(model.id,prompt,probe,signal)).text :
        (await apiText(change.provider, credential, { ...model, model: model.id }, prompt, probe, signal)).text
      try {
        const value = JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1'))
        z.strictObject({ ok: z.literal(true) }).parse(value)
      } catch { throw new AgentFailure('format') }
      saveProvider(change.revision, change.provider, model, change.imageModel, key, method)
      if (change.ticket) browserStatus(change.ticket,true)
      break
    }
    case 'disconnect':
      updatePlan(change.revision, list => {
        const index = list.findIndex(p => p.id === change.provider)
        list[index] = { id: change.provider, enabled: false, model: '', imageModel: '', cost: 'account', version: change.provider }
      })
      break
    case 'toggle':
      updatePlan(change.revision, list => {
        const profile = list.find(p => p.id === change.provider)!
        if (change.enabled && !configured(profile)) throw new AgentFailure('auth')
        profile.enabled = change.enabled
      })
      break
    case 'order':
      updatePlan(change.revision, list => list.sort((a, b) => change.providers.indexOf(a.id) - change.providers.indexOf(b.id)))
      break
  }
  return agentSettings(secure)
}
