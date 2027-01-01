import { z } from 'zod'
import { sourceManifest } from '~/server/services/extensions'
import { defaultDownloadDelay, maximumDelayMs, setDownloadSettings } from '../../services/download-settings'
export default defineEventHandler(async event => {
  const body = z.object({ source: z.string().regex(/^[a-z][a-z0-9.-]{0,79}$/), rateLimit: z.boolean(), delayMs:z.number().int().min(0).max(maximumDelayMs).nullable().optional() }).strict().safeParse(await readBody(event))
  if (!body.success) throw createError({statusCode:400,statusMessage:'Invalid rate limit.'})
  const {source,rateLimit,delayMs}=body.data
  const manifest=await sourceManifest(source)
  const defaultDelayMs=defaultDownloadDelay(manifest.mediaType)
  const saved=await setDownloadSettings(source,rateLimit,delayMs===defaultDelayMs?null:delayMs)
  return {...saved,defaultDelayMs,delayMs:saved.delayMs ?? defaultDelayMs}
})
