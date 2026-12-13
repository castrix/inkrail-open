import { filterLanguages, matchesLanguage, matchesBrowseQuery } from '../../../shared/utils/browse'
import { getCatalog } from '../../services/tachiyomi/catalog'
import { installedTachi } from '../../services/tachiyomi/registry'
import { initialOrigin } from '../../../shared/utils/tachiyomi'

export default defineEventHandler(async event => {
  const q = getQuery(event)
  setHeader(event, 'cache-control', 'private, no-store')
  const repoId = typeof q.repo === 'string' ? q.repo : ''
  const query = String(q.q || '').trim().toLowerCase().slice(0, 100)
  const selected = filterLanguages(String(q.languages || '').split(',').filter(Boolean))
  const page = Math.min(1000, Math.max(1, Math.floor(Number(q.page) || 1)))
  const adult = q.adult === '1'
  try {
    const [catalog, installed] = await Promise.all([getCatalog(), installedTachi()])
    const hidden = new Set(installed.map(item => (item.origin || initialOrigin).repoId + '/' + item.packageName))
    const visible = catalog.items.filter(item => (!repoId || item.origin.repoId === repoId) && (adult || item.rating !== 'ADULT'))
    const languages = [...new Set(visible.flatMap(item => item.sources.map(source => source.language)))]
    const matches = visible.filter(pkg => !hidden.has(pkg.origin.repoId + '/' + pkg.packageName) &&
      matchesLanguage({ language: pkg.sources.length > 1 ? 'all' : pkg.sources[0]!.language, sources: pkg.sources }, selected) &&
      (!query || matchesBrowseQuery({ id: pkg.packageName, name: pkg.name, mediaType: 'MANGA', language: pkg.sources.length > 1 ? 'all' : pkg.sources[0]!.language, ...pkg.origin }, query) ||
        pkg.sources.some(s => s.name.toLowerCase().includes(query))))
    const entries = matches.slice((page - 1) * 40, page * 40).map(({ jarUrl, apkUrl, origin, ...item }) => ({
      ...item, sources: item.sources.map(({ homeUrl, ...source }) => source),
      language: item.sources.length > 1 ? 'all' : item.sources[0]!.language, id: item.packageName, bridge: true,
      ...origin, contentRating: item.rating
    }))
    return { entries, total: matches.length, page, more: matches.length > page * 40, languages, updated: catalog.updated, stale: !!catalog.stale }
  } catch {
    throw createError({ statusCode: 502, statusMessage: 'Extension catalogs unavailable. Installed sources still work.' })
  }
})
