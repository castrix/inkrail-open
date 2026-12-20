import { issueLabels, type AgentIssue } from '../../../shared/utils/ai-agents'
import { retryAfterMilliseconds } from '../../utils/source-rate-limit'

const cooldown: Partial<Record<AgentIssue, number>> = {
  quota: 30 * 60_000, auth: 15 * 60_000, model: 10 * 60_000, pricing: 60 * 60_000,
  limit: 60_000, network: 60_000, timeout: 60_000
}

// Only these fixed messages cross into job logs, the database and the browser.
// Provider responses can contain parts of the prompt or even credentials.
export class AgentFailure extends Error {
  readonly delay: number
  constructor(readonly issue: AgentIssue, retryMs = 0) {
    super(issueLabels[issue])
    this.delay = cooldown[issue] ? (retryMs > 0 && Number.isFinite(retryMs) ? Math.max(1000, retryMs) : cooldown[issue]) : 0
  }
}

export function providerFailure(error: unknown, status = 0, retryAfter?: string | null) {
  if (error instanceof AgentFailure) return error
  const raw = error instanceof Error ? error.message : String(error)
  const hint = retryAfter || raw.match(/\bretry-after:\s*([^\r\n]+)/i)?.[1]
  const duration = raw.match(/(?:retry|try again) in\s+([\d.]+)\s*(ms|s(?:ec(?:onds?)?)?|m(?:in(?:utes?)?)?|h(?:ours?)?)\b/i)
  const ms = hint ? retryAfterMilliseconds(hint.trim()) : duration
    ? Math.ceil(Number(duration[1]) * (/^ms$/i.test(duration[2]!) ? 1 : /^m/i.test(duration[2]!) ? 60_000 : /^h/i.test(duration[2]!) ? 3_600_000 : 1000))
    : 0
  const fail = (issue: AgentIssue) => new AgentFailure(issue, ms)
  if (/content[_ -]?(?:filter|policy)|moderation|safety|prohibited.content|refusal|blocked (?:by|for)|policy violation/i.test(raw)) return fail('refused')
  if (status === 413 || /context[_ ](?:length|window)|max(?:imum)?[_ ](?:input|output|context) (?:tokens|length)|too many (?:input )?tokens|prompt (?:is )?too long|token limit exceeded/i.test(raw)) return fail('context')
  if (status === 402 || /insufficient[_ ](?:quota|credits?|balance)|usage[ _-]?limit|quota (?:exceeded|exhausted)|out of (?:credits|tokens)|billing|(?:exceeded|exhausted) (?:your |the )?(?:current |daily |monthly )?quota|credit balance|\b402\b/i.test(raw)) return fail('quota')
  if (status === 429 || /\b429\b|too many requests|rate[_ -]?limit|resource_exhausted/i.test(raw)) return fail('limit')
  if ([401, 403].includes(status) || /\b(?:401|403|ENOENT|EACCES)\b|not (?:logged|signed) in|(?:log|sign) in (?:to|required)|unauthenticated|unauthorized|authentication|api[_ -]?key|invalid.token|token (?:has )?expired|refresh.token|access.denied/i.test(raw)) return fail('auth')
  if (status === 404 || /model.*(?:not (?:found|supported|available)|unavailable|does not exist|deprecated)|no endpoints|unsupported model/i.test(raw)) return fail('model')
  if (/response[_ -]?(?:format|jsonschema)|structured[_ -]outputs?|(?:json[_ -]?)?schema (?:is )?(?:not supported|unsupported)/i.test(raw)) return fail('format')
  if (status === 408 || status === 504 || /timed? ?out|stopped producing output|deadline exceeded/i.test(raw)) return fail('timeout')
  if (status >= 500 || /(?:^|\D)5\d\d\b|fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|network|overloaded|connection (?:closed|failed)|routing discovery failed|stream disconnected|app-server (?:exited|is not connected)|temporarily unavailable/i.test(raw)) return fail('network')
  return fail('request')
}
