import { libraryVisibility, listingScope } from '../services/library-visibility'
import { sourceRevision } from '../services/source-revisions'
import { visibleReelResults } from '../services/reel-blocks'
import { isBridgeSource } from '../../shared/utils/tachiyomi'
import { baiduSettings } from '~/server/services/baidu-sync'
import prisma from '~/server/lib/prisma'
import { sourceList, invokeSource } from '~/server/services/extensions'
import { cachedSourceSearch } from '~/server/services/search-cache'
import { rememberSourceCovers } from '~/server/services/source-cover-cache'

export default defineEventHandler(async (event) => {
  const query = String(getQuery(event).q || '').trim()
  const includeAdult = ['1', 'true'].includes(String(getQuery(event).includeAdult || ''))
  const includePrivate = ['1', 'true'].includes(String(getQuery(event).includePrivate || ''))
  const scope = String(getQuery(event).scope || 'all')
  const requestedSource = String(getQuery(event).source || 'all')
  const source = requestedSource
  const revalidate = ['1', 'true'].includes(String(getQuery(event).revalidate || ''))
  if (!query) return { query, local: [], sources: [], errors: [] }

  const local = scope === 'sources' ? [] : await prisma.novel.findMany({
    where: {
      AND: [listingScope(libraryVisibility(event), { includePrivate })],
      ...(source !== 'all' ? { sourceSite: source } : {}),
      OR: [
        { titleOriginal: { contains: query } }, { titleTranslated: { contains: query } },
        { author: { contains: query } }, { category: { contains: query } },
        { description: { contains: query } }, { tagsJson: { contains: query } }
      ]
    },
    orderBy: { updatedAt: 'desc' }, take: 40,
    select: { id: true, slug: true, mediaType: true, contentRating: true, titleOriginal: true, titleTranslated: true, author: true, category: true, sourceSite: true, sourceNovelId: true, coverPath: true, coverUrl: true }
  })
  const { cdn } = local.length ? await baiduSettings() : { cdn: false }
  const localResults = local.map(item => ({ ...item, coverUrl: item.coverPath || ((cdn || isBridgeSource(item.sourceSite)) && item.coverUrl) ? `/api/novels/${item.id}/cover` : item.coverUrl }))
  if (scope === 'local') return { query, local: localResults, sources: [], errors: [] }

  async function timed<T>(promise: Promise<T>, source: string, wait: number) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([promise, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(source + ' timed out')), wait)
      })])
    } finally { clearTimeout(timer) }
  }
  const requests: Array<{ source: string, run: Promise<any> }> = []
  for (const manifest of await sourceList()) {
    if ((source !== 'all' && source !== manifest.id) || (!includeAdult && manifest.contentRating === 'ADULT') || !manifest.capabilities.includes('search')) continue
    const key = 'global:' + manifest.id + ':' + sourceRevision(manifest.id) + ':' + query
    const search = cachedSourceSearch(key, () => invokeSource(manifest.id, 'search', { query, page: 1 }), revalidate)
    const results = manifest.mediaType === 'REELS' ? search.then(value => visibleReelResults(manifest.id, value)) : search
    requests.push({ source: manifest.id, run: timed(results, manifest.name, isBridgeSource(manifest.id) ? 65_000 : 15_000) })
  }
  const settled = await Promise.allSettled(requests.map(request => request.run))
  const sources = settled.flatMap((result, index) => result.status === 'fulfilled'
    ? (result.value.results || []).slice(0, 12).map((item: any) => ({ ...item, sourceSite: requests[index]!.source }))
    : [])
  for (const request of requests) rememberSourceCovers(request.source, sources.filter((item: any) => item.sourceSite === request.source))
  const errors = settled.flatMap((result, index) => result.status === 'rejected' ? [{ source: requests[index]!.source, message: result.reason instanceof Error ? result.reason.message : String(result.reason) }] : [])
  const cache = settled.flatMap((result, index) => result.status === 'fulfilled' ? [{ source: requests[index]!.source, ...(result.value._cache || {}) }] : [])
  return {
    query,
    local: localResults,
    sources, errors, cache
  }
})
