import type { AgentMeter, ProviderId, UsageReport, UsageWindow } from '../../../shared/utils/ai-agents'
import { CodexAppServer } from '../codex-app-server'
import { configured, providerKey, routerState, workerUsage, type Route } from './state'
import { codexAccount } from './codex-connection'
import { providerRequest } from './catalog'
import { readCommand } from './cli-host'

const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null

// Project only public counters. Account info, credit IDs, key labels and upstream errors stay server-side.
export function codexMeter(response: any): AgentMeter | undefined {
  const limits = response?.rateLimitsByLimitId?.codex ?? response?.rateLimits
  const windows: UsageWindow[] = []
  for (const item of [limits?.primary,limits?.secondary]) {
    const used = number(item?.usedPercent)
    if (used === null) continue
    const seconds = number(item.resetsAt)
    windows.push({ minutes:number(item.windowDurationMins), used, reset:seconds && seconds < 8640000000000 ? seconds*1000 : null })
  }
  if (windows.length) return { kind:'windows', windows }
}

export function openRouterMeter(response: any): AgentMeter | undefined {
  const data = response?.data
  const today = number(data?.usage_daily)
  const limit = number(data?.limit)
  const remaining = number(data?.limit_remaining)
  if (today !== null || remaining !== null) return { kind:'key', today, limit, remaining }
}

function resetTime(value: unknown) {
  if (typeof value !== 'string') return null
  return number(Date.parse(value))
}

// The CLI reports fractions remaining, not percentages used. A subscription
// may include several model families with independent quota buckets.
export function antigravityMeter(response: any, model: string): AgentMeter | undefined {
  const groups = response?.command?.data?.groups
  if (response?.status !== 'SUCCESS' || !Array.isArray(groups)) return
  const family = model.toLowerCase().split(/[-./]/)[0]
  const matches = groups.filter(g => typeof g?.name === 'string' &&
    g.name.toLowerCase().split(/[^a-z0-9]+/).includes(family))
  const group = matches.length === 1 ? matches[0] : groups.length === 1 ? groups[0] : undefined
  if (!Array.isArray(group?.buckets)) return
  const windows: UsageWindow[] = []
  for (const b of group.buckets) {
    const fraction = number(b?.remaining_fraction)
    if (fraction === null || fraction > 1) continue
    const minutes = b.window === 'weekly' ? 10080 : b.window === 'daily' ? 1440 : b.window === 'hourly' ? 60 : null
    windows.push({ minutes, used:Math.round((1-fraction)*1000)/10, reset:resetTime(b.reset_time),
      ...(b.window === 'monthly' ? { period:'monthly' as const } : {}) })
  }
  if (windows.length) return { kind:'windows', windows }
}

export function openCodeMeter(response: any): AgentMeter | undefined {
  const windows: UsageWindow[] = []
  for (const key of ['rolling','weekly','monthly'] as const) {
    const bucket = response?.usage?.[key]
    const used = number(bucket?.percent)
    if (used === null || used > 100) continue
    windows.push({ minutes:key === 'rolling' ? 300 : key === 'weekly' ? 10080 : null,
      used, reset:resetTime(bucket.resetsAt), ...(key === 'monthly' ? { period:'monthly' as const } : {}) })
  }
  if (windows.length) return { kind:'windows', windows }
}

async function readMeter(profile: Route) {
  if (profile.id === 'codex') {
    const client = new CodexAppServer({requestTimeoutMs:6000})
    try { return codexMeter(await client.rateLimits()) }
    finally { client.close() }
  }
  if (profile.id === 'gemini' && profile.method === 'agy') {
    return readCommand('agy',['usage','--json'],stdout => antigravityMeter(JSON.parse(stdout),profile.model))
  }
  if ((profile.id === 'openrouter' || profile.id === 'opencode') && profile.secret) {
    const key = providerKey(profile)
    if (!key) return
    const timeout = AbortSignal.timeout(6000)
    if (profile.id === 'opencode') return openCodeMeter(await providerRequest('opencode','/go/v1/usage',key,undefined,timeout))
    return openRouterMeter(await providerRequest('openrouter','/key',key,undefined,timeout))
  }
}

const cache = new Map<ProviderId,{version:string, expires:number, pending:boolean, value:Promise<AgentMeter | undefined>}>()
function meter(profile: Route, refresh: boolean) {
  const found = cache.get(profile.id)
  if (found && found.version === profile.version && (found.pending || !refresh && found.expires > Date.now())) return found.value
  const record = {
    version:profile.version, expires:Date.now()+60_000, pending:true,
    value:readMeter(profile).catch(() => undefined).then(value => {
      record.pending = false
      record.expires = Date.now() + (value ? 60_000 : 10_000)
      return value
    })
  }
  cache.set(profile.id,record)
  return record.value
}

export async function usageReport(secure: boolean, refresh = false): Promise<UsageReport> {
  const { providers, revision } = routerState()
  const totals = workerUsage()
  const usage: UsageReport['usage'] = {}
  await Promise.all(providers.map(async p => {
    const connected = configured(p) && (p.id !== 'codex' || await codexAccount() === 'connected')
    if (!connected) cache.delete(p.id)
    const {provider, ...local} = totals.find(row => row.provider === p.id)!
    usage[provider] = {
      ...local,
      meter:secure && connected ? await meter(p, refresh) : undefined
    }
  }))
  return { revision, usage }
}
