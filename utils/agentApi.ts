import type { AgentAction } from '~/shared/utils/ai-agents'

export async function agentRequest<T>(body: AgentAction, signal?: AbortSignal): Promise<T> {
  const result: unknown = await $fetch('/api/settings/ai-agents', {
    method: 'POST', headers: { 'x-inkrail-agents': '1' }, cache: 'no-store', retry: 0, body, signal
  })
  return result as T
}

export function agentMessage(error: unknown) {
  const response = error as { data?: { statusMessage?: string }, statusCode?: number }
  return response.statusCode === 401 ? 'Unlock Inkrail to manage providers.' :
    response.data?.statusMessage || 'Could not reach Inkrail. Check your connection and try again.'
}
