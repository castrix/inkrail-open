export const sessionStates = ['CLOSED', 'OPENING', 'READY', 'VERIFICATION_REQUIRED', 'ERROR'] as const
export type SessionState = typeof sessionStates[number]
export const forumIssues = ['loading','verification','signed_out','two_step','rate_limited','unavailable','missing'] as const
export type ForumIssue = typeof forumIssues[number]
export const forumIssueLabel: Record<ForumIssue,string> = {
  loading:'Opening forum…', verification:'Finish the check here. Your session stays on the PC.',
  signed_out:'Sign in from Source settings or use the keyboard on your PC.',
  two_step:'Enter the two-step code in the forum window on your PC.',
  rate_limited:'The forum is limiting requests. Try again later.',
  unavailable:'Couldn’t reach the forum. Close this window and retry.',
  missing:'The page is unavailable to this account.'
}
export const imageIssues = ['verification','stalled','sign_in','denied','missing','rate_limited','loading','no_image','unavailable'] as const
export type ImageIssue = typeof imageIssues[number]
export const imageIssueLabel: Record<ImageIssue,string> = {
  verification:'Verification pending', sign_in:'Sign in on the PC', denied:'Access denied', missing:'Image not found',
  stalled:'Waiting for GoonBox. View here resumes the same tab.',
  rate_limited:'Too many requests', loading:'Loading image…', no_image:'No full image yet', unavailable:'Image unavailable'
}
export type BrowserSession = {
  status: SessionState, canClose: boolean, checkedAt: number, lastReadyAt: number | null,
  forumIssue?: ForumIssue
  imageIssue?: ImageIssue, imageReady?: boolean, imagePaused?: boolean
  imageWidth?: number, imageHeight?: number, imageToken?: string
}
export type SessionSource = {
  id: string, name: string, icon?: string, host: string, enabled: boolean, running: boolean, waiting: number, verificationView?: boolean
  parent?: string, engine?: string, media?: boolean, testImageUrl?: string
}
export type SessionSettings = {
  owner: boolean, local: boolean, remoteEnabled: boolean, managed: boolean, canControl: boolean, sources: SessionSource[]
}

export const statusLabels: Record<SessionState,string> = {
  CLOSED: 'On demand', OPENING: 'Opening…', READY: 'Ready', VERIFICATION_REQUIRED: 'Verify', ERROR: 'Check failed'
}
