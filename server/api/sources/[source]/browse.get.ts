import { sourceRevision } from '../../../services/source-revisions'
import { cachedSummary } from '~/server/services/source-summary'
import { z } from 'zod'
import { invokeSource, sourceManifest } from '~/server/services/extensions'
import { cachedSourceSearch } from '~/server/services/search-cache'
import { rememberSourceCovers } from '~/server/services/source-cover-cache'
import { labelSourceResults } from '~/server/services/source-result-state'
export default defineEventHandler(async event => {
  const params = z.object({
    query: z.string().max(500).default(''),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    revalidate: z.enum(['0', '1']).optional()
  }).passthrough().parse(getQuery(event))
  const source = getRouterParam(event, 'source')!
  const manifest = await sourceManifest(source)
  if (['FORUM', 'REELS'].includes(manifest.mediaType)) throw createError({ statusCode: 404, statusMessage: 'No book catalog for this source' })
  const { revalidate, ...request } = params
  request.query = request.query.trim()
  if (source === 'hitomi') request.deferMetadata = true
  const cacheParams = Object.fromEntries(Object.entries(request).sort(([left], [right]) => left.localeCompare(right)))
  const cacheKey = `browse:${source}:${sourceRevision(source)}:${manifest.version || 'builtin'}:${JSON.stringify(cacheParams).toLowerCase()}`
  const method = request.query && !manifest.capabilities.includes('browse') && manifest.capabilities.includes('search') ? 'search' : 'browse'
  const response = await cachedSourceSearch(cacheKey, () => invokeSource(source, method, request), revalidate === '1')
  const items = Array.isArray(response?.results) ? response.results.map((item: any) =>
    item.deferred ? cachedSummary(source, item.sourceNovelId) || item : item) : []
  rememberSourceCovers(source, items)
  const results = await labelSourceResults(source, items)
  return { ...response, results }
})
