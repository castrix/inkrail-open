import { z } from 'zod'
import { codexWorker, type CodexRunOptions } from '../codex-app-server'
import { providerNames, type AgentTask, type ProviderId } from '../../../shared/utils/ai-agents'
import { AgentFailure, providerFailure } from './errors'
import { available, providerKey, recordAttempt, routerState, type Route } from './state'
import { apiText } from './remote'
import { type Credential } from './catalog'
import { googleAccess } from './browser-login'
import { freeText } from './opencode'
import { cliWorkers } from './cli-worker'
import { nativeClient } from '../../../shared/utils/ai-agents'

export type AgentIdentity = { provider: string, model: string }

function apiKey(route: Route) {
  try { return providerKey(route) } catch { throw new AgentFailure('auth') }
}

type Attempt<T> = { model: string, output: T, partial?: AgentFailure, tokens?: number }
export async function routeAgent<T>(task: AgentTask, signal: AbortSignal,
  run: (route: Route, key: Credential, fallback: boolean) => Promise<Attempt<T>>,
  supports:(route:Route)=>boolean=()=>true) {
  const attempted = new Set<ProviderId>()
  let rejected: Error | undefined
  while (true) {
    signal.throwIfAborted()
    // A connection can be removed or put on hold by another worker mid-job.
    const eligible = routerState().providers.filter(p => !attempted.has(p.id) && available(p, task) && supports(p))
    const route = eligible[0]
    if (!route) {
      if (rejected) throw rejected
      throw Object.assign(new Error('Waiting for an available AI ' + task + ' provider. Check Settings → AI agents.'), { code: 'AI_UNAVAILABLE' })
    }
    attempted.add(route.id)
    let result: Attempt<T>
    try {
      const key = route.id === 'codex' ? '' : apiKey(route)
      const credential = route.id === 'gemini' && route.method === 'browser' ? await googleAccess(key,signal) : key
      result = await run(route, credential, eligible.length > 1)
      signal.throwIfAborted()
    } catch (error) {
      signal.throwIfAborted()
      // Never retry local disk/validation code errors, explicit refusals, or cancellation.
      if (!(error instanceof AgentFailure)) throw error
      const model = task === 'image' ? route.imageModel : route.model || process.env.CODEX_TRANSLATION_MODEL || 'configured-default'
      recordAttempt(route, task, model, error.issue, error.delay)
      const message = new Error(providerNames[route.id] + ' · ' + error.message)
      if (error.issue === 'refused' || error.issue === 'request') throw message
      if (!error.delay) rejected = message
      continue
    }
    recordAttempt(route, task, result.model, result.partial?.issue || null, result.partial?.delay, result.tokens)
    const identity: AgentIdentity = { provider: route.id === 'codex' ? 'codex-cli' : route.id, model: result.model }
    return { output: result.output, identity }
  }
}

type TextJob = Required<Pick<CodexRunOptions, 'cwd' | 'prompt' | 'signal'>> & {
  schema: Parameters<typeof z.fromJSONSchema>[0], model: string, effort: string, validate?: (result: any) => void
  reviewImages?:string[]
}

export function parseOutput(text: string, schema: z.ZodType, validate?: TextJob['validate']) {
  const raw = text.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1')
  if (/^(?:i(?:['’]m sorry| can(?:not|['’]t))|sorry,|request blocked)/i.test(raw)) throw new AgentFailure('refused')
  try {
    const value = JSON.parse(raw)
    schema.parse(value)
    validate?.(value)
    return raw
  } catch { throw new AgentFailure('format') }
}

export function routeText(job: TextJob) {
  const schema = z.fromJSONSchema(job.schema)
  return routeAgent('text', job.signal, async (route, key, fallback) => {
    const model = route.model || job.model
    let result
    if (route.id === 'codex') {
      result = await codexWorker.run({
        cwd: job.cwd, prompt: job.prompt, model, effort: job.effort, outputSchema: job.schema,reviewImages:job.reviewImages,
        idleTimeoutMs: 3 * 60_000, signal: job.signal, checkAccount: true, allowFallback: fallback
      }).catch(error => { throw providerFailure(error) })
    } else if (nativeClient(route.method)) {
      result = await cliWorkers.run(route.method,model,route.cost,job.prompt,job.schema as object,job.signal)
    } else if (route.id === 'opencode' && route.cost === 'free') {
      result = await freeText(model, job.prompt, job.schema as object, job.signal)
    } else {
      result = await apiText(route.id, key, route, job.prompt, job.schema as object, job.signal)
    }
    return { output: parseOutput(result.text, schema, job.validate), model: result.model || model || 'configured-default', tokens:result.tokens }
  },route=>!job.reviewImages?.length || route.id==='codex')
}
