import { readerMedia } from './reader-media'
import { archiveSocialSignIns, type ArchiveSocialSignIn } from './archive-social-sign-in'

export const FILESTER_HOSTS = ['filester.me', 'filester.gg', 'filester.si']
export function socialArchivePlatform(input: URL): ArchiveSocialSignIn | null {
  const host = input.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '')
  if (['x.com', 'twitter.com'].includes(host) && /\/status\/\d+/.test(input.pathname)) return 'x'
  if (host === 'instagram.com' && /^\/(p|reel|reels|tv)\/[^/]+/.test(input.pathname)) return 'instagram'
  if (['facebook.com', 'fb.watch'].includes(host) && (input.pathname !== '/' || input.searchParams.has('v'))) return 'facebook'
  return null
}

export function canonicalArchiveUrl(value: string) {
  if (!URL.canParse(value.trim())) throw new Error('Enter a complete HTTPS link.')
  const url = new URL(value.trim())
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('Paste an HTTPS archive URL')
  url.hash = ''
  const host = url.hostname.replace(/^www\./, '')
  if (FILESTER_HOSTS.includes(host)) {
    const match = url.pathname.match(/^\/d\/([A-Za-z0-9]+)\/?$/)
    if (!match) throw new Error('Paste a Filester download page URL, such as https://filester.me/d/bLhmYNa')
    return `https://${host}/d/${match[1]}`
  }
  const social = socialArchivePlatform(url)
  if (social === 'instagram') { url.hostname = 'instagram.com'; url.search = '' }
  if (social === 'x') { url.hostname = host === 'twitter.com' ? 'twitter.com' : 'x.com'; url.search = '' }
  if (!social && !/\.(zip|cbz|7z|cb7|rar|cbr|tar)(?:$)/i.test(url.pathname) && !readerMedia(url.pathname)) throw new Error('Paste a Filester link, a direct archive or media file, or an X, Instagram, or Facebook post URL')
  return url.href
}

// A download label must not include signed URL parameters or an entire payload.
export function archiveLinkInfo(value: string) {
  const fallback = { source: 'Archive', title: 'Archive download', kind: 'archive' as const, site: null }
  if (!value || !URL.canParse(value)) return fallback
  const url = new URL(value)
  const site = socialArchivePlatform(url)
  const host = url.hostname.replace(/^www\./, '')
  const file = url.pathname.split('/').filter(Boolean).at(-1) || ''
  if (site) {
    const source = archiveSocialSignIns[site].label
    return { site, source, title: source + ' post' + (file ? ' · ' + file : ''), kind: 'post' as const }
  }
  if (FILESTER_HOSTS.includes(host)) return { ...fallback, source: 'Filester', title: 'Filester · ' + file }
  let title = file || host
  try { title = decodeURIComponent(title) } catch { /* Keep the original filename. */ }
  return { site: null, source: host || fallback.source, title, kind: readerMedia(file)?.mediaType || 'archive' as const }
}
