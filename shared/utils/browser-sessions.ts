export const sessionStates = ['CLOSED', 'OPENING', 'READY', 'VERIFICATION_REQUIRED', 'ERROR'] as const
export type SessionState = typeof sessionStates[number]
export type BrowserSession = { status: SessionState, canClose: boolean, checkedAt: number, lastReadyAt: number | null }
export type SessionSource = {
  id: string, name: string, icon?: string, host: string, enabled: boolean, running: boolean, waiting: number
}
export type SessionSettings = {
  owner: boolean, local: boolean, remoteEnabled: boolean, managed: boolean, canControl: boolean, sources: SessionSource[]
}

export const statusLabels: Record<SessionState,string> = {
  CLOSED: 'On demand', OPENING: 'Opening…', READY: 'Ready', VERIFICATION_REQUIRED: 'Verify on PC', ERROR: 'Check failed'
}
