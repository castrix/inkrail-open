// Source errors may arrive directly from an extension, through H3 or over the worker RPC.
function sourceCodes(error: unknown) {
  const e = error as { code?: string, data?: { code?: string }, message?: string } | undefined
  return [e?.data?.code, e?.code, e?.message]
}

// An explicit publisher restriction is scoped to one chapter. Do not treat
// a time-out, a failed parse or an ordinary HTTP failure as a restriction.
export function unavailableChapter(error: unknown) {
  return sourceCodes(error).includes('CHAPTER_UNAVAILABLE')
}

export function agentWaiting(error: unknown) {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'AI_UNAVAILABLE'
}

export function jobFailure(error: unknown) {
  const codes = sourceCodes(error)
  const message = error instanceof Error ? error.message : String(error)
  if (agentWaiting(error)) return { status: 'PENDING', error: message, completedAt: null, startedAt: null }
  if (codes.includes('WAITING_FOR_ACCESS')) {
    return { status:'WAITING_FOR_ACCESS', error:'Verify the source in Settings → Browser sessions.', completedAt:null }
  }
  if (codes.includes('SOURCE_UNAVAILABLE')) return { status:'PAUSED', error:message, completedAt:null }
  return { status:'FAILED', error:message, completedAt:new Date() }
}
