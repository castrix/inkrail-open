import { preferenceField } from '../../../services/tachiyomi/preferences'
import { installedSource } from '../../../services/tachiyomi/registry'
import { adapterRequest } from '../../../services/tachiyomi/runtime'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'no-store')
  const { source, pkg } = await installedSource(String(getQuery(event).source || ''), true)
  if (!source.configurable) return []
  const fields = await adapterRequest<any[]>(pkg, 'preferences', { source: source.id })
  return fields.map(preferenceField).filter(Boolean)
})
