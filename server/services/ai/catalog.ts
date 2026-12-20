import { z } from 'zod'
import type { AgentModel, ApiProvider } from '../../../shared/utils/ai-agents'
import { AgentFailure, providerFailure } from './errors'

const bases = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openrouter: 'https://openrouter.ai/api/v1',
  opencode: 'https://opencode.ai/inference'
}

// No user-provided endpoints, redirects, key in URL or opaque response errors.
export type Credential = string | { token: string, project: string }
export async function providerRequest(provider: ApiProvider, path: string, key: Credential, body?: unknown, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(body ? 3 * 60_000 : 15_000)
  const headers: Record<string, string> = { accept: 'application/json' }
  if (key) {
    if (typeof key !== 'string') {
      if (provider !== 'gemini') throw new AgentFailure('auth')
      headers.authorization = 'Bearer ' + key.token
      headers['x-goog-user-project'] = key.project
    } else if (provider === 'gemini' || (provider === 'opencode' && path.startsWith('/google/'))) headers['x-goog-api-key'] = key
    else headers.authorization = 'Bearer ' + key
  }
  if (body) headers['content-type'] = 'application/json'
  try {
    const response = await fetch(bases[provider] + path, {
      headers, method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    const raw = await response.text()
    let data
    try { data = JSON.parse(raw) } catch { /* Also handle non-JSON gateway errors. */ }
    const error = data?.error || data?.choices?.[0]?.error
    if (!response.ok || error) {
      const status = response.ok ? Number(error?.code) || 0 : response.status
      const hint = response.headers.get('retry-after') || (error?.details as any[] | undefined)
        ?.find?.(detail => typeof detail?.retryDelay === 'string')?.retryDelay?.replace(/s$/, '')
      throw providerFailure(error ? JSON.stringify(error) : raw.slice(0, 500), status, hint)
    }
    if (!data || typeof data !== 'object') throw new AgentFailure('format')
    return data
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof AgentFailure) throw error
    throw new AgentFailure(timeout.aborted ? 'timeout' : 'network')
  }
}

export const modelId = z.string().regex(/^[a-zA-Z0-9~][a-zA-Z0-9._~:/@+-]{0,159}$/)
const validId = (value: unknown): value is string => modelId.safeParse(value).success
function label(row: any, id: string) {
  return typeof row === 'string' && row.length <= 160 ? row : id
}

async function geminiModels(key: Credential) {
  const models: AgentModel[] = []
  let next = ''
  const pages = new Set<string>()
  const ids = new Set<string>()
  do {
    if (pages.has(next)) throw new AgentFailure('format')
    pages.add(next)
    const result = await providerRequest('gemini', '/models?pageSize=1000' + (next ? '&pageToken=' + encodeURIComponent(next) : ''), key)
    for (const row of result.models || []) {
      if (typeof row?.name !== 'string') continue
      const id = row.name.replace(/^models\//, '')
      if (!validId(id) || ids.has(id) || !row.supportedGenerationMethods?.includes('generateContent')) continue
      const modes = row.supportedResponseModalities ?? row.outputModalities
      // Prefer explicit capabilities. Older catalogs only signal non-text outputs in their labels.
      const hasModes = Array.isArray(modes) && modes.length > 0
      const image = hasModes ? modes.includes('IMAGE') : /\bimage\b/i.test(id+' '+row.displayName)
      if (!image && (hasModes ? !modes.includes('TEXT') : /\b(tts|live|audio|robotics|embedding|computer-use|deep-research)\b/i.test(id))) continue
      ids.add(id)
      models.push({ id, name: label(row.displayName, id), task:image?'image':'text', cost: 'account',
        structured: row.supportsStructuredOutput ?? !id.startsWith('gemma-') })
    }
    next = typeof result.nextPageToken === 'string' ? result.nextPageToken : ''
  } while (next)
  return models
}

async function openRouterModels() {
  const [chat, art] = await Promise.all([
    providerRequest('openrouter', '/models', ''),
    providerRequest('openrouter', '/images/models', '').catch(() => null)
  ])
  const models: AgentModel[] = []
  for (const row of chat.data || []) {
    if (!validId(row.id) || row.id.endsWith(':batch') || !row.architecture?.output_modalities?.includes('text') ||
      row.architecture.output_modalities.includes('image') || (row.endpoints && !row.endpoints.includes('/api/v1/chat/completions'))) continue
    const free = (row.id === 'openrouter/free' || row.id.endsWith(':free')) &&
      Number(row.pricing?.prompt) === 0 && Number(row.pricing?.completion) === 0
    models.push({ id: row.id, name: label(row.name, row.id), task: 'text', cost: free ? 'free' : 'metered',
      structured: row.id === 'openrouter/free' || !!row.supported_parameters?.includes('structured_outputs') })
  }
  for (const row of art?.data || []) {
    // Both views need text-to-image and the second view needs a reference.
    const refs = row.supported_parameters?.input_references
    if (validId(row.id) && refs?.min === 0 && refs.max >= 1 && row.architecture?.input_modalities?.includes('text')) {
      models.push({ id: row.id, name: label(row.name, row.id), task: 'image', cost: 'metered' })
    }
  }
  return models
}

async function openCodeModels(signal?: AbortSignal) {
  const catalog = await providerRequest('opencode', '/v1/models', '', undefined, signal)
  const models: AgentModel[] = []
  for (const row of catalog.data || []) {
    if (!validId(row.id)) continue
    const name = label(row.name, row.id)
    if (row.type === 'chat' && row.api?.['chat-completions']) {
      const free = row.cost?.text?.input?.price === 0 && row.cost?.text?.output?.price === 0
      models.push({ id: row.id, name, task: 'text', cost: free ? 'free' : 'metered' })
    } else if (row.type === 'image' && row.api?.['generate-content'] && row.id.startsWith('gemini-')) {
      models.push({ id: row.id, name, task: 'image', cost: 'metered' })
    }
  }
  return models
}

// OpenRouter enforces a per-request price ceiling. For OpenCode, check the
// current public listing before sending worker content to a saved free model.
export async function verifyFreeOpenCodeModel(model: string, signal: AbortSignal) {
  const selected = (await openCodeModels(signal)).find(m => m.task === 'text' && m.id === model)
  if (!selected) throw new AgentFailure('model')
  if (selected.cost !== 'free') throw new AgentFailure('pricing')
}

export async function apiModels(provider: ApiProvider, credential: Credential, free = false) {
  const key = typeof credential === 'string' ? credential : credential.token
  const catalog = await (provider === 'gemini' ? geminiModels(credential) : provider === 'openrouter' ? openRouterModels() :
    openCodeModels().then(list => list.filter(item => free === (item.cost === 'free'))))
  const models = key ? catalog.filter(m => !m.name.includes(key) && !m.id.includes(key)) : catalog
  if (!models.some(m => m.task === 'text')) throw new AgentFailure('model')
  const rank = (model: AgentModel) => model.id === 'openrouter/free' ? 0 : model.cost === 'free' ? 1 : model.task === 'image' ? 3 : 2
  return models.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}
