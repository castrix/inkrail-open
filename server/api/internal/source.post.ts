import { invokeSource, sourceList, sourceManifest } from '~/server/services/extensions'
import { withNativeTransfer } from '~/server/services/native-transfer'
import { isBridgeSource } from '~/shared/utils/tachiyomi'
import { holdSourceDownloads } from '~/server/services/source-access'
import { currentMediaToken } from '~/server/services/forum-collection'

export default defineEventHandler(async event => {
  const body = await readBody(event)
  try {
    if (body.method === 'forum-archive-handle') {
      return { token:currentMediaToken(body.source,body.params?.ref) }
    }
    if (body.method === 'list') {
      return body.source && !isBridgeSource(body.source) ? [await sourceManifest(body.source)] : await sourceList()
    }
    const result = await withNativeTransfer(body.source, body.method, body.params?.purpose,
      () => invokeSource(body.source, body.method, body.params), () => event.node.res.destroyed)
    if (body.method === 'asset' && !isBridgeSource(body.source) && getHeader(event, 'accept') === 'application/octet-stream') {
      setHeader(event, 'content-type', 'application/octet-stream')
      setHeader(event, 'cache-control', 'no-store')
      return Buffer.from(result.base64, 'base64')
    }
    return result
  }
  catch (error: any) {
    if (error.data?.code === 'WAITING_FOR_ACCESS' && typeof body.source === 'string' && body.source) {
      await holdSourceDownloads(body.source)
    }
    throw createError({ statusCode: error.statusCode || 502, statusMessage: 'Source request failed', data: {
      message: error.data?.message || error.message, code: error.data?.code || error.code,
      ...(error.statusCode === 429 && { origin: error.data?.origin, retryAt: error.data?.retryAt })
    } })
  }
})
