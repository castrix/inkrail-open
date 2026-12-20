export const agentProviders = ['codex', 'gemini', 'openrouter', 'opencode'] as const
export type ProviderId = typeof agentProviders[number]
export type ApiProvider = Exclude<ProviderId, 'codex'>
export type BrowserProvider = 'gemini' | 'openrouter'
export const nativeClients = ['agy','gemini-cli','ori','opencode-cli'] as const
export type NativeClient = typeof nativeClients[number]
export type ClientState = 'connected' | 'signed-out' | 'unavailable'
export type HostSessions = Record<NativeClient,ClientState>
export const clientNames = { agy:'Antigravity', 'gemini-cli':'Gemini CLI', ori:'Ori CLI', 'opencode-cli':'OpenCode CLI' } as const
export const clientProvider = { agy:'gemini', 'gemini-cli':'gemini', ori:'openrouter', 'opencode-cli':'opencode' } as const
export const nativeClient = (method?:string): method is NativeClient => nativeClients.some(id=>id===method)
export type ConnectionMethod = 'key' | 'browser' | 'free' | 'cli' | NativeClient
export type AgentTask = 'text' | 'image'
export const providerNames = {
  codex: 'Codex', gemini: 'Gemini', openrouter: 'OpenRouter', opencode: 'OpenCode'
} as const
export const keyPages: Record<ApiProvider, string> = {
  gemini: 'https://aistudio.google.com/api-keys',
  openrouter: 'https://openrouter.ai/settings/keys',
  opencode: 'https://opencode.ai/console'
}

export const issueLabels = {
  auth: 'Check your sign-in or API key',
  quota: 'Quota or credits exhausted',
  limit: 'Rate limit reached',
  network: 'Provider unavailable',
  timeout: 'Provider timed out',
  model: 'Model unavailable',
  pricing: 'Model is no longer listed as free. Review your choice.',
  context: 'Input or response exceeds the model limit',
  format: 'Invalid response from the model',
  refused: 'Provider declined this request',
  request: 'Provider rejected this request'
}
export type AgentIssue = keyof typeof issueLabels
export type AgentModel = {
  id: string
  name: string
  task: AgentTask
  cost: 'free' | 'metered' | 'account'
  structured?: boolean
  /** Existing ACP selections without an explicit effort resolve to this variant. */
  defaultFor?: string
  variant?: { modelId:string, modelName:string, effort:string, effortName:string }
}
export type AgentHold = { issue: AgentIssue, until: number }
export type UsageWindow = { minutes: number | null, used: number, reset: number | null, period?: 'monthly' }
export type AgentMeter =
  | { kind: 'windows', windows: UsageWindow[] }
  | { kind: 'key', today: number | null, limit: number | null, remaining: number | null }
export type AgentUsage = {
  attempts: number, failed: number, art: number, last: number | null
  tokens: number | null, measured: number, hourly: number[]
  meter?: AgentMeter
}
export type UsageReport = { revision: number, usage: Partial<Record<ProviderId, AgentUsage>> }
export type AgentProvider = {
  id: ProviderId
  method?: ConnectionMethod
  enabled: boolean
  connected: boolean
  model: string
  imageModel: string
  cost: AgentModel['cost']
  holds: Partial<Record<AgentTask, AgentHold>>
}
export type AgentActivity = {
  id: number
  provider: ProviderId
  task: AgentTask
  model: string
  issue: AgentIssue | null
  at: number
}
export type AgentSettings = {
  sessions: HostSessions
  googleLogin: boolean
  openCodeCli: boolean
  revision: number
  workers: boolean
  secure: boolean
  codex: 'connected' | 'signed-out' | 'unavailable'
  codexDefault: string
  providers: AgentProvider[]
  recent: AgentActivity[]
}
export type DeviceLogin = { url: string, code: string, id: string }
export type AgentSelection = { provider: ProviderId, key?: string, ticket?: string, free?: boolean, client?:NativeClient }
export type BrowserLogin = { id: string, url: string }
export type AgentAction =
  | { action: 'start-cli', client:'ori'|'agy' }
  | { action: 'check-cli' | 'cancel-cli', id:string }
  | { action: 'submit-cli', id:string, code:string }
  | { action: 'authorize', provider: BrowserProvider }
  | { action: 'check-browser' | 'cancel-browser', id: string }
  | ({ action: 'models' } & AgentSelection)
  | ({ action: 'connect', model: string, imageModel: string, revision: number, allowMetered: boolean } & AgentSelection)
  | { action: 'disconnect', provider: ApiProvider, revision: number }
  | { action: 'toggle', provider: ProviderId, enabled: boolean, revision: number }
  | { action: 'order', providers: ProviderId[], revision: number }
  | { action: 'login' }
  | { action: 'cancel-login' | 'check-login', id: string }
