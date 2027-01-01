import { sourceList } from '~/server/services/extensions'
import { defaultDownloadDelay, getDownloadSettings } from '~/server/services/download-settings'
import { sourceOrder } from '../../../shared/utils/tachiyomi'

export default defineEventHandler(async () => {
  const sources = (await sourceList()).sort(sourceOrder)
  return Promise.all(sources.map(async source => {
    const current=await getDownloadSettings(source.id)
    const defaultDelayMs=defaultDownloadDelay(source.mediaType)
    return { ...current, defaultDelayMs, delayMs:current.delayMs ?? defaultDelayMs,
      name:source.name, repoBadge:source.repoBadge, language:source.language }
  }))
})
