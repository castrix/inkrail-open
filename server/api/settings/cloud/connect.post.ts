import { z } from 'zod'
import { r2Configured, saveR2Profile } from '~/server/services/r2-client'
import { localCredentialForm } from '~/server/utils/cloud-host'

const credentials = z.object({
  endpoint: z.string().trim().max(160),
  bucket: z.string().trim().max(63),
  key: z.string().trim().regex(/^[a-zA-Z0-9_-]{12,128}$/),
  secret: z.string().trim().regex(/^[a-zA-Z0-9+_=/.-]{24,256}$/)
}).strict()

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  if (!localCredentialForm(event)) throw createError({ statusCode: 403, statusMessage: 'Connect R2 on this PC over localhost' })
  if (r2Configured()) throw createError({ statusCode: 409, statusMessage: 'A profile is already configured' })
  if (!getHeader(event, 'content-type')?.startsWith('application/json') || Number(getHeader(event, 'content-length')) > 4096) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid setup request' })
  }
  const result = credentials.safeParse(await readBody(event).catch(() => null))
  if (!result.success) throw createError({ statusCode: 400, statusMessage: 'Check the R2 credentials' })
  const input = result.data
  if (/^[a-f0-9]{32}$/.test(input.endpoint)) input.endpoint = 'https://' + input.endpoint + '.r2.cloudflarestorage.com'
  try { await saveR2Profile(input) }
  catch { throw createError({ statusCode: 400, statusMessage: 'Could not verify or save the R2 connection' }) }
  return { connected: true }
})
