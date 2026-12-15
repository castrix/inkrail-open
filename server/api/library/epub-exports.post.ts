import { z } from 'zod'
import { ensureEpubs } from '../../services/epub-exports'

const request = z.object({
  slugs: z.array(z.string().min(1).max(300)).min(1).max(40),
  retry: z.boolean().optional()
})

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const { slugs, retry } = await readValidatedBody(event, request.parse)
  const jobs = await ensureEpubs([...new Set(slugs)], retry)
  for (const job of jobs) if (job.pending) event.waitUntil(job.pending)
  return jobs.map(job => job.status)
})
