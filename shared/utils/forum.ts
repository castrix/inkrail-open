export const forumStatuses = ['ok', 'signed_out', 'invalid_credentials', 'verification', 'rate_limited',
  'unavailable', 'expired', 'invalid_response', 'search_rejected', 'busy', 'close_browser', 'missing'] as const
export type ForumStatus = (typeof forumStatuses)[number]
export const imageAccessReasons = ['denied','missing','rate_limited','unavailable','verification','browser_only','open_viewer'] as const
export type ImageAccess = (typeof imageAccessReasons)[number]
export const imageAccessText: Record<ImageAccess,string> = {
  open_viewer:'The original hasn’t loaded. You can retry here.',
  verification:'Choose Verify here to complete the check in Inkrail.',
  browser_only:'Automatic loading is paused. Choose Verify here to continue.',
  denied:'GoonBox denied access to this image.',
  missing:'GoonBox could not find this image.',
  rate_limited:'GoonBox has temporarily limited requests. Try again later.',
  unavailable:'GoonBox couldn’t load the original. Try opening it in your browser.'
}
export type ForumManifest = { id: string; name: string; baseUrl: string; contentRating: string }
export type ForumRequest = { action: 'watched'; cursor?: string }
  | { action: 'search'; query: string; titlesOnly: boolean; cursor?: string }
  | { action: 'connect'; username: string; password: string }
  | { action: 'disconnect' }
  | ({ action: 'thread' } & ForumTarget)
  | { action: 'media'; token: string; start?: number; end?: number }
  | { action: 'preview'; token:string }
export type ForumRow = {
  id: string; path: string; title: string; forum?: string; author?: string; activity?: number
  replies?: string; views?: string; unread: boolean; thumbnail?: string; post?: string
}
export const forumFormats = ['p','div','span','strong','em','u','s','sub','sup','mark','h2','h3','h4','code','pre','blockquote','spoiler','ul','ol','li','table','thead','tbody','tr','th','td','hr','br'] as const
export const forumProviders = ['YouTube','Vimeo','Streamable','RedGIFs','Dailymotion','Twitch','Giphy','Turbo','Cyberdrop','External'] as const
export type ForumProvider = typeof forumProviders[number]
export type ForumFormat = typeof forumFormats[number]
export type ForumMedia = ({ kind: 'image' | 'audio' | 'video'; token: string; full?: string; poster?: string; label?: string; href?: string }
  | { kind: 'embed'; provider: ForumProvider; key: string; label?: string; href?: string; player?:string; variant?:'channel'|'vod'; start?:number; poster?:string; token?:string }
  | { kind: 'share'; token:string; href:string; label?:string; poster?:string; service?:string; downloadable?:boolean }
  | { kind: 'archive'; token:string; label:string; href?:string; poster?:string }) & { fileId?: string; saveId?:string; bytes?:number }
export type ThreadCollection = {
  slug?:string; count:number; shelf?:string
  singles?:Record<string,string>
  items:Record<string, { state:'queued'|'running'|'saved'|'failed'|'paused'; progress?:number; total?:number; error?:string }>
}
export type ForumTarget = { id: string; page: number | 'unread' | 'latest'; post?: string }
export type ForumPart = { kind: 'text'; text: string }
  | { kind: 'element'; format: ForumFormat; children: ForumPart[]; label?: string; post?: string
      align?: 'left' | 'center' | 'right' | 'justify'; color?: string; size?: 'small' | 'large' | 'larger' }
  | { kind: 'link'; href: string; text: string }
  | ({ kind: 'thread'; text: string } & ForumTarget)
  | ForumMedia
export type ForumPost = {
  id: string; number?: number; author: string; avatar?: string; role?: string; createdAt?: number; editedAt?: number
  unread?: boolean; reactions?: string; parts: ForumPart[]
}
export type ThreadPage = {
  id: string; title: string; path: string; forum?: string; prefix?: string; page: number; pages: number
  focus?: string; posts: ForumPost[]; poll?: { title: string; options: { text: string; votes?: string }[] }
}
export type ForumAsset = { kind: 'image' | 'thumb' | 'video' | 'audio'; base64: string; type?: string; start?: number; total?: number }
export type ForumResponse = { status: ForumStatus; collection?:ThreadCollection; rows?: ForumRow[]; next?: string; thread?: ThreadPage; media?: ForumAsset; preview?:ForumMedia[]; imageAccess?:ImageAccess }
export const forumGuidance: Record<ForumStatus | 'owner', string> = {
  ok: 'Connected.',
  signed_out: 'Sign in to see your watched threads and search the forum.',
  invalid_credentials: 'Sign-in failed. Check your details or sign in with the host browser.',
  verification: 'Complete the forum check here or open the browser from Source settings on your PC.',
  rate_limited: 'The forum is limiting requests. Wait a minute before trying again.',
  unavailable: 'Inkrail couldn’t reach the forum. Retry or check the browser session.',
  expired: 'This results page has expired. Refresh to start again.',
  missing: 'This thread is unavailable or your account does not have access.',
  invalid_response: 'Inkrail couldn’t read this page. Check the session in Source settings.',
  search_rejected: 'Try a different or longer search term.',
  busy: 'Another forum request is running. Try again in a moment.',
  close_browser: 'Close the source browser window on the host PC, then retry.',
  owner: 'Unlock Inkrail with the owner password to access this private source.'
}
