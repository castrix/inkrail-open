import { z } from 'zod'
import { BackupError } from '~/server/services/cloud-catalog'
import { pauseDownload, startSetup } from '~/server/services/cloud-setup-state'
import { cloudSettings } from '~/server/services/cloud-settings'
import { runBaiduSync } from '~/server/services/baidu-sync'
import { setR2Sync } from '~/server/services/r2-state'
import { startR2Sync } from '~/server/services/r2-sync'

const request = z.object({
  provider: z.enum(['baidu','r2']),
  action: z.enum(['inspect','stream','download','initialize','pause','sync']),
  revision: z.string().regex(/^[a-f0-9]{64}$/).optional()
}).strict()

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const input = request.safeParse(await readBody(event))
  if (!input.success) throw createError({ statusCode: 400, statusMessage: 'Invalid backup action' })
  const { provider, action, revision } = input.data
  const settings = await cloudSettings()
  if (provider === 'r2' && !settings.r2.bucket) throw createError({ statusCode: 409, statusMessage: 'Connect R2 first' })
  try {
    if (action === 'pause') pauseDownload(provider)
    else if (action === 'sync') {
      if (settings.mount || (provider === 'r2' ? !settings.r2.enabled || settings.r2.running : settings.paused || settings.running)) throw new BackupError('busy')
      if (provider === 'r2') {
        await setR2Sync({ syncNow: true })
        event.waitUntil(startR2Sync())
      } else event.waitUntil(runBaiduSync(new Date(), undefined, true).catch(() => {}))
    } else {
      if ((action === 'stream' || action === 'download') && !settings.mount &&
          (settings.r2.enabled || !settings.paused || settings.r2.running || settings.running)) throw new BackupError('conflict')
      startSetup(provider, action, revision)
    }
    setResponseStatus(event, 202)
    return { accepted: true }
  } catch (error) {
    const code = error instanceof BackupError ? error.code : 'local'
    throw createError({ statusCode: 409, statusMessage: 'Cannot start backup action', data: { code } })
  }
})
