import { invokeSource, sourceList } from '~/server/services/extensions'
import { holdSourceDownloads } from '~/server/services/source-access'

export default defineEventHandler(async event => {
  const body = await readBody(event)
  try { return body.method === 'list' ? await sourceList() : await invokeSource(body.source, body.method, body.params) }
  catch (error: any) {
    if (error.data?.code === 'WAITING_FOR_ACCESS' && typeof body.source === 'string' && body.source) {
      await holdSourceDownloads(body.source)
    }
    throw createError({ statusCode: error.statusCode || 502, statusMessage: 'Source request failed', data: {
      message: error.data?.message || error.message, code: error.data?.code || error.code
    } })
  }
})
