import { timingSafeEqual } from 'node:crypto'
import { getRequestURL } from 'h3'
import { requireOwner } from '~/server/utils/auth'

export default defineEventHandler((event) => {
  const path = getRequestURL(event).pathname
  if (path === '/api/internal/source') {
    const expected = process.env.INKRAIL_WORKER_TOKEN || ''; const actual = getHeader(event, 'x-inkrail-worker') || ''
    if (!expected || expected.length !== actual.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(actual))) throw createError({ statusCode: 401, statusMessage: 'Worker authentication required' })
    return
  }
  const bypass = useRuntimeConfig().authBypass && !path.startsWith('/api/extensions')
  const protectedMutation = /^\/api\/settings\/cloud(?:\/|$)/.test(path) || /^\/api\/libraries(?:\/|$)/.test(path) || /^\/api\/(?:jobs\/(?:cancel|resume-all|[^/]+\/resume)|translations\/cancel|browser\/sessions|sources\/[^/]+\/(?:browser|browser-view|resolve|resume)|manga\/[^/]+\/sync|novels\/import|library\/epub-exports)\/?$/.test(path)
  if (bypass && !path.startsWith('/api/apps') && !protectedMutation && !/\/reels\/(?:save|blocks)\/?$/.test(path) && !['/api/settings/cloud', '/api/speedtest/cdn', '/api/downloads/baidu', '/api/jobs/workers', '/api/novel-language', '/api/archives/thread-file', '/api/manga/downloads', '/api/novels/downloads', '/api/browse/migrate'].includes(path)) return
  if (!path.startsWith('/api/')) return
  if (!['GET', 'HEAD', 'OPTIONS'].includes(event.method)) {
    const origin = getHeader(event, 'origin')
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== getHeader(event, 'host'))) throw createError({ statusCode: 403, statusMessage: 'Cross-origin request rejected' })
  }
  if (bypass || path === '/api/auth/login') return
  requireOwner(event)
})
