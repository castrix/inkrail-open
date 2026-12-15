import { randomBytes } from 'node:crypto'
import type { H3Event } from 'h3'

// Some native players issue range requests from a media process without cookies.
// The authenticated page can delegate one clip to that player for a short time.
// A grant cannot be exchanged for the owner's session, post data or other media.
type Grant = { source:string; token:string; peer:string; expires:number; until:number }
const grants = new Map<string,Grant>()
const peer = (event:H3Event) => [event.node.req.socket.remoteAddress, getHeader(event,'host')].join('|')
export function grantPlayback(event:H3Event, source:string, token:string) {
  const now=Date.now()
  for (const [key,g] of grants) if (g.expires <= now) grants.delete(key)
  while (grants.size >= 48) grants.delete(grants.keys().next().value!)
  const key=randomBytes(24).toString('base64url')
  grants.set(key,{source,token,peer:peer(event),expires:now + 60_000,until:now + 30*60_000})
  return key
}
export function playbackGrant(event:H3Event, key:string) {
  const grant=grants.get(key)
  if (!grant || grant.peer !== peer(event)) return
  const now=Date.now()
  if (grant.expires <= now) {grants.delete(key);return}
  const site=getHeader(event,'sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') return
  grant.expires = Math.min(grant.until, now + 3*60_000)
  return grant
}
export function clearPlayback(source?:string) {
  for (const [key,g] of grants) if (!source || g.source===source) grants.delete(key)
}
