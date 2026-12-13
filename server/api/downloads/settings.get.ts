import { sourceList } from '~/server/services/extensions'
import { getDownloadSettings } from '~/server/services/download-settings'
import { sourceOrder } from '../../../shared/utils/tachiyomi'

export default defineEventHandler(async () => {
  const sources = (await sourceList()).sort(sourceOrder)
  return Promise.all(sources.map(async source => ({
    ...await getDownloadSettings(source.id),
    name: source.name, repoBadge: source.repoBadge, language: source.language
  })))
})
