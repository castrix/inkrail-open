import { closeTachiyomi } from '../services/tachiyomi/runtime'
import { randomBytes } from 'node:crypto'
import { extensionManager } from '../services/extensions'
import { closeWorkers, startWorkers } from '../services/worker-pool'
import { closeLogin } from '../services/ai/codex-connection'

export default defineNitroPlugin(nitroApp => {
  process.env.INKRAIL_WORKER_TOKEN ||= randomBytes(32).toString('hex')
  nitroApp.hooks.hook('close', () => {
    closeWorkers()
    closeLogin()
    closeTachiyomi()
    extensionManager().close()
  })
  void startWorkers().catch(error => console.error('[inkrail worker startup]', error))
})
