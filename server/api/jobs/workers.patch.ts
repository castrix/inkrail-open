import { z } from 'zod'
import { startWorkers, dynamicSchema, planSchema } from '../../services/worker-pool'

const counts = z.object({ desired: planSchema, previous: planSchema }).strict()
const settings = z.union([counts.extend({ dynamic: dynamicSchema, previousDynamic: dynamicSchema }), counts])

export default defineEventHandler(async event => {
  const body = settings.safeParse(await readBody(event))
  if (!body.success) throw createError({ statusCode: 400, statusMessage: 'Invalid worker counts or dynamic queues' })
  const { desired, previous } = body.data
  return (await startWorkers()).update(desired, previous, 'dynamic' in body.data ? body.data : undefined)
})
