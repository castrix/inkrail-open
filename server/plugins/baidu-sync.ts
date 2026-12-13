import { runBaiduSync } from '~/server/services/baidu-sync'

export default defineNitroPlugin(app => {
  if (process.env.INKRAIL_DISABLE_BACKGROUND_JOBS === 'true') return
  const tick = () => runBaiduSync().catch(error => console.error('[baidu sync]', error.message))
  void tick()
  const timer = setInterval(tick, 60_000)
  app.hooks.hook('close', () => { clearInterval(timer) })
})
