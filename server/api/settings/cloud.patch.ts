import { z } from 'zod'
import { baiduSettings } from '~/server/services/baidu-sync'
import { cloudSettings, guardCloudChange } from '~/server/services/cloud-settings'
import { r2Client } from '~/server/services/r2-client'
import { setR2Sync } from '~/server/services/r2-state'
import { startR2Sync } from '~/server/services/r2-sync'

// Credentials can only be configured on the host. The browser can select
// an existing provider, manage backups, or start a scan.
const changes = z.union([
  z.object({ cdn: z.boolean().optional(), provider: z.enum(['baidu', 'r2']).optional() })
    .strict().refine(value => value.cdn !== undefined || value.provider),
  z.object({ paused: z.boolean() }).strict(),
  z.object({ r2Enabled: z.boolean() }).strict(),
  z.object({ syncNow: z.literal(true) }).strict()
])

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const parsed = changes.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid cloud settings' })
  const change = parsed.data
  await guardCloudChange(change)
  if ('paused' in change) {
    await baiduSettings(change.paused)
  } else if ('r2Enabled' in change || 'syncNow' in change) {
    try {
      await setR2Sync('syncNow' in change ? { syncNow: true } : { enabled: change.r2Enabled })
    } catch { throw createError({ statusCode: 503, statusMessage: 'Check R2 configuration on the host' }) }
    if ('syncNow' in change || change.r2Enabled) event.waitUntil(startR2Sync())
  } else {
    if (change.provider === 'r2' || (change.cdn && !change.provider && (await baiduSettings()).provider === 'r2')) {
      try { await r2Client() }
      catch { throw createError({ statusCode: 409, statusMessage: 'Configure R2 on the host first' }) }
    }
    await baiduSettings(undefined, change.cdn, change.provider)
  }
  return cloudSettings()
})
