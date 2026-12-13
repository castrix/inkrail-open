import { startWorkers } from '../../services/worker-pool'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'no-store')
  return (await startWorkers()).snapshot()
})
