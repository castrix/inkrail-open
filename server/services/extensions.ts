import { resolve } from 'node:path'
import { availableParallelism } from 'node:os'
import { chapterIntervalMs, getDownloadSettings, paceChapterStart } from './download-settings'
import { ExtensionManager } from '../../extensions/runtime.mjs'
import { dataRoot } from './storage'
import { nativeOrigin, nativeSources } from './source-origin'
import { bridgeSources } from './tachiyomi/registry'
import { isBridgeSource } from '../../shared/utils/tachiyomi'
import { invokeTachi, tachiAsset } from './tachiyomi/source'

const globalExtensions = globalThis as unknown as { extensionManager?: ExtensionManager }
export function extensionManager(): ExtensionManager {
  return globalExtensions.extensionManager ||= new ExtensionManager(dataRoot())
}
export async function sourceList(): Promise<any[]> {
  if (process.env.INKRAIL_CORE_URL) return coreCall('list', {})
  const [native, bridge] = await Promise.all([extensionManager().list().then(nativeSources), bridgeSources()])
  return native.concat(bridge)
}
// Library copies remain readable when an extension is disabled or missing.
export async function sourceAttribution(id: string) {
  if (id === 'archive') return { sourceName: 'Archive', repoBadge: 'Built-in' }
  const manifest = await sourceManifest(id).catch(() => null)
  if (!manifest) return {}
  return { sourceName: manifest.name, repoBadge: manifest.repoBadge, contentWarning: manifest.contentWarning }
}
async function coreCall(method: string, params: any): Promise<any> {
  // The host may have a queued chapter per worker, in addition to the RPC.
  const paced = method==='chapter' || (method==='threads' || method==='reels') && params.params?.purpose==='download'
  const delay = paced ? (await getDownloadSettings(params.source)).delayMs ?? (method==='chapter'?chapterIntervalMs:0) : 0
  const queueTime = Math.min(2_000_000_000,Math.max(delay,method==='chapter'?chapterIntervalMs:0)*availableParallelism())
  const binary = method === 'asset' && !isBridgeSource(params.source)
  const response = await fetch(`${process.env.INKRAIL_CORE_URL}/api/internal/source`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-inkrail-worker': process.env.INKRAIL_WORKER_TOKEN || '',
      accept: binary ? 'application/octet-stream' : 'application/json' },
    body: JSON.stringify({ method, ...params }), signal: AbortSignal.timeout(70000 + queueTime)
  })
  // Keep accepting the JSON protocol while older hosts/workers drain.
  if (binary && response.ok && response.headers.get('content-type')?.startsWith('application/octet-stream')) {
    return Buffer.from(await response.arrayBuffer())
  }
  const body = await response.json() as any
  if (!response.ok) throw Object.assign(new Error(body.data?.message || body.statusMessage || 'Source request failed'), {
    code: body.data?.code, statusCode: body.statusCode || response.status,
    ...(response.status === 429 && { data: { origin: body.data?.origin, retryAt: body.data?.retryAt } })
  })
  return body
}
export async function invokeSource(source: string, method: string, params: any = {}): Promise<any> {
  if (process.env.INKRAIL_CORE_URL) return coreCall(method, { source, params })
  try {
    if (method === 'chapter') await paceChapterStart(source)
    if ((method==='threads' || method==='reels') && params?.purpose==='download') {
      await paceChapterStart(source,0)
      const {purpose:_,...request}=params
      params=request
    }
    return isBridgeSource(source) ? await invokeTachi(source, method, params) : await extensionManager().invoke(source, method, params)
  } catch (error: any) {
    if (error.code === 'WAITING_FOR_ACCESS' || error.message === 'WAITING_FOR_ACCESS') {
      throw createError({ statusCode: 409, statusMessage: 'Source verification required',
        data: { code: 'WAITING_FOR_ACCESS', message: 'Verify this source in Settings → Browser sessions.' } })
    }
    if (error.statusCode === 429 && !isBridgeSource(source)) {
      throw createError({ statusCode:429, statusMessage:'Source rate limited', data:{
        code:'RATE_LIMITED', message:'Source rate limit reached. Retry after the cooldown.',
        retryAfterMs:Number(error.data?.retryAfterMs) || 60_000
      } })
    }
    throw createError({ statusCode: error.code === 'SOURCE_UNAVAILABLE' ? 503 : error.statusCode || 502, statusMessage: error.code === 'SOURCE_UNAVAILABLE' ? 'Source unavailable' : 'Source request failed', data: { code: error.code || 'SOURCE_REQUEST_FAILED', message: error.message || 'The source did not respond. Check your connection and retry.' } })
  }
}
export async function sourceManifest(id: string): Promise<any> {
  let manifest
  if (isBridgeSource(id)) manifest = (await sourceList()).find(source => source.id === id)
  else if (process.env.INKRAIL_CORE_URL) manifest = (await coreCall('list', { source: id })).find((source: any) => source.id === id)
  else {
    const item = await extensionManager().source(id)
    if (item) manifest = { ...item.manifest, ...await nativeOrigin(item, item.repositories) }
  }
  if (!manifest) throw Object.assign(new Error('Source unavailable. Install or enable its extension to resume.'), { code: 'SOURCE_UNAVAILABLE', statusCode: 503 })
  return manifest
}
export async function sourceAsset(source: string, url: string, referer?: string, purpose?: 'download'): Promise<Buffer> {
  if (!process.env.INKRAIL_CORE_URL && isBridgeSource(source)) return tachiAsset(source, url)
  const result = await invokeSource(source, 'asset', { url, referer, ...(purpose ? { purpose } : {}) })
  return Buffer.isBuffer(result) ? result : Buffer.from(result.base64, 'base64')
}
