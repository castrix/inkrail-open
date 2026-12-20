import { r2Configured } from '~/server/services/r2-client'
import { startR2Sync } from '~/server/services/r2-sync'
import { startR2Deletes } from '~/server/services/r2-deletes'

export default defineNitroPlugin(app => {
  if (process.env.INKRAIL_DISABLE_BACKGROUND_JOBS === 'true') return
  const scan = () => { if (r2Configured()) void startR2Deletes().then(() => startR2Sync()) }
  scan()
  const timer = setInterval(scan, 30_000)
  app.hooks.hook('close', () => { clearInterval(timer) })
})
