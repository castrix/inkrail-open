import { validPreference } from '../../../services/tachiyomi/preferences'
import { invalidateSource } from '../../../services/source-revisions'
import { z } from 'zod'
import { installedSource } from '../../../services/tachiyomi/registry'
import { adapterRequest, retirePackage } from '../../../services/tachiyomi/runtime'

export default defineEventHandler(async event => {
  const input = z.object({
    source: z.string().max(80), position: z.number().int().nonnegative().max(1000), value: z.string().max(4000)
  }).safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode: 400, statusMessage: 'Invalid setting' })
  const { source, pkg } = await installedSource(input.data.source, true)
  if (!source.configurable) throw createError({ statusCode: 400, statusMessage: 'No settings for this source' })
  const pref = (await adapterRequest<any[]>(pkg, 'preferences', { source: source.id }))[input.data.position]
  if (!validPreference(pref, input.data.position, input.data.value)) throw createError({ statusCode: 400, statusMessage: 'Unavailable setting or invalid choice' })
  await adapterRequest(pkg, 'preferences', { source: source.id, position: input.data.position, value: input.data.value })
  await retirePackage(pkg)
  invalidateSource(input.data.source)
  return { ok: true }
})
