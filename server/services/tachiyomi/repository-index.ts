import { createHash } from 'node:crypto'
import { fingerprint, signedIndex } from '../../../extensions/runtime.mjs'
import { publicInkrail, repositoryUrl, type RepositoryInfo } from '../../../shared/utils/repositories'
import { tachiyomiPublisher as publisher, type TachiPackage, type ExtensionSource } from '../../../shared/utils/tachiyomi'
import { apkFingerprint } from './runtime'
import { readIndex } from './index-format'

export type Release = TachiPackage & { jarUrl?: string; apkUrl?: string }
export type TachiRepo = Omit<RepositoryInfo, 'count' | 'updates' | 'updated'>
export const keiyoushi: TachiRepo = { id: 'kei', name: publisher.name, url: publisher.index, badge: publisher.badge, fingerprint: publisher.signingKey, kind: 'tachiyomi' }
const keiyoushiJar = /^https:\/\/github\.com\/keiyoushi\/extensions\/releases\/download\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+\.jar$/
const icon = /^https:\/\/cdn\.jsdelivr\.net\/gh\/keiyoushi\/extensions-source@[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_./-]+\.png$/
const packageName = /^eu\.kanade\.tachiyomi\.extension\.[A-Za-z\d_]+\.[A-Za-z\d_]+$/
const maxIndex = 8 * 1024 * 1024
const local = (host: string) => ['127.0.0.1', 'localhost', '[::1]'].includes(host)
function validLink(value: string, base: string) {
  const url = new URL(value, base)
  if (url.username || url.password || url.href.length > 4096 ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && local(url.hostname))) ||
      (local(url.hostname) && !local(new URL(base).hostname)) ||
      (base.startsWith('https:') && url.protocol !== 'https:')) throw new Error('The repository contains an invalid or insecure link.')
  return url.href
}

export async function boundedFetch(url: string, limit: number) {
  const signal = AbortSignal.timeout(35_000)
  let link = validLink(url, url)
  for (let i = 0; i <= 5; i++) {
    const response = await fetch(link, { signal, redirect: 'manual', headers: { 'user-agent': 'Inkrail extension installer' } })
    if ([301,302,303,307,308].includes(response.status)) {
      await response.body?.cancel()
      const next = response.headers.get('location')
      if (!next) break
      link = validLink(next, link)
      continue
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      throw Object.assign(new Error('Repository download failed (HTTP ' + response.status + '). Check the index URL.'), { status: response.status })
    }
    if (Number(response.headers.get('content-length')) > limit) {
      await response.body.cancel()
      throw new Error('Repository file exceeds size limit.')
    }
    const chunks: Uint8Array[] = []
    let size = 0
    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > limit) {
        await reader.cancel()
        throw new Error('Repository file exceeds size limit.')
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks)
  }
  throw new Error('Too many or invalid redirects.')
}
function resource(value: unknown, base: string, pattern: RegExp) {
  if (typeof value !== 'string' || !value) return ''
  try {
    const url = new URL(validLink(value, base))
    return pattern.test(url.pathname) ? url.href : ''
  } catch { return '' }
}

export function parseCatalog(json: any, repo: TachiRepo = keiyoushi): Release[] {
  if (json?.signingKey !== repo.fingerprint || !Array.isArray(json?.extensionList?.extensions)) {
    throw new Error(repo.name + ' publisher or catalog format changed. No new packages were accepted.')
  }
  const entries: Release[] = []
  const seen = new Set<string>()
  const builtIn = repo.id === 'kei'
  for (const item of json.extensionList.extensions) {
    if (typeof item?.packageName !== 'string' || !packageName.test(item.packageName) || item.packageName.length > 200 ||
        seen.has(item.packageName) || !/^1\.[3-6]$/.test(item.extensionLib) || !Array.isArray(item.sources) ||
        typeof item.name !== 'string' || !item.name.trim() || !Number.isSafeInteger(Number(item.versionCode)) ||
        Number(item.versionCode) < 0 || !/^1\.[3-6]\.\d+$/.test(item.versionName) || !item.versionName.startsWith(item.extensionLib + '.')) continue
    const jarUrl = resource(item.resources?.jarUrl, repo.url, /\/[\w.-]+\.jar$/i)
    const apkUrl = resource(item.resources?.apkUrl, repo.url, /\/[\w.-]+\.apk$/i)
    if (builtIn && (item.extensionLib !== '1.6' || !keiyoushiJar.test(jarUrl))) continue
    if (!jarUrl && !apkUrl) continue
    const sources: ExtensionSource[] = []
    const ids = new Set<string>()
    for (const source of item.sources) {
      if (typeof source?.id !== 'string' || !/^[1-9]\d{0,18}$/.test(source.id) || BigInt(source.id) > 9223372036854775807n ||
          ids.has(source.id) || !/^[a-zA-Z0-9-]{1,32}$/.test(source.language || '') || typeof source.name !== 'string') continue
      ids.add(source.id)
      sources.push({
        id: source.id, name: source.name.slice(0, 160), language: source.language,
        homeUrl: typeof source.homeUrl === 'string' && /^https?:\/\//.test(source.homeUrl) ? source.homeUrl : ''
      })
    }
    if (!sources.length || sources.length > 500) continue
    seen.add(item.packageName)
    const warning = String(item.contentWarning)
    const image = resource(item.resources?.iconUrl, repo.url, /\.(png|webp|jpe?g)$/i)
    entries.push({
      name: item.name.trim().slice(0, 160), packageName: item.packageName, version: item.versionName, versionCode: Number(item.versionCode),
      iconUrl: builtIn ? (icon.test(image) ? image : '') : image.startsWith('https:') ? image : '',
      ...(jarUrl ? { jarUrl } : { apkUrl }), sources,
      rating: ['CONTENT_WARNING_SAFE','SAFE','1'].includes(warning) ? 'SAFE' : ['CONTENT_WARNING_MIXED','MIXED','2'].includes(warning) ? 'MIXED' : 'ADULT'
    })
  }
  if (!entries.length) throw new Error('No compatible Tachiyomi extensions found. Check that the repository is active.')
  return entries.sort((a, b) => a.name.localeCompare(b.name))
}

function legacy(items: any[]) {
  const extensions = items.flatMap(item => {
    if (!item || !/^[\w.-]+\.apk$/.test(item.apk) || !Array.isArray(item.sources) ||
      /^(outdated app|update to mihon|repo moved|repository moved)/i.test(item.name || '')) return []
    return [{
      name: String(item.name || '').replace(/^(Tachiyomi|Mihon):\s*/i, ''), packageName: item.pkg,
      versionName: String(item.version), versionCode: item.code, extensionLib: String(item.version).split('.').slice(0,2).join('.'),
      resources: { apkUrl: 'apk/' + item.apk, iconUrl: 'icon/' + item.apk + '.png' },
      contentWarning: Number(item.nsfw) === 0 ? 'SAFE' : 'NSFW',
      sources: item.sources.map((s: any) => ({ id: s?.id, language: s?.lang || item.lang, name: s?.name, homeUrl: s?.baseUrl }))
    }]
  })
  return { extensions }
}

function normalizeKey(value: unknown) {
  return typeof value === 'string' ? value.replace(/[:\s]/g, '').toLowerCase() : ''
}

async function firstIndex(urls: string[]) {
  for (const url of urls) {
    try {
      return { url, json: readIndex(await boundedFetch(url, maxIndex)) }
    } catch (error: any) {
      if (error?.status !== 404 || url === urls.at(-1)) throw error
    }
  }
  throw new Error('Missing repository index.')
}

async function resolveIndex(url: string) {
  // A GitHub project link may point to an APK-only store or to the native
  // Inkrail layout. Remember the actual index, so future checks are direct.
  const address = new URL(url)
  if (address.hostname === 'raw.githubusercontent.com' && /^\/[^/]+\/[^/]+\/repo\/index\.pb$/.test(address.pathname)) {
    return firstIndex([url, ...['index.min.json','index.json','../main/repository/index.json'].map(path => new URL(path, url).href)])
  }
  return firstIndex([url])
}

export async function inspectIndex(input: string, pinned?: string): Promise<{ info: RepositoryInfo, items: Release[] }> {
  const initial = await resolveIndex(repositoryUrl(input))
  const url = initial.url
  let at = url
  let json = initial.json
  if (json?.payload && json?.publicKey) {
    const key = url === publicInkrail.index ? publicInkrail.fingerprint : pinned || fingerprint(json.publicKey)
    const repo = signedIndex(json, key)
    return { info: { id: repo.fingerprint, kind: 'inkrail', url, name: repo.name, badge: 'Inkrail',
      fingerprint: repo.fingerprint, count: repo.packages.length }, items: [] }
  }
  let meta: any
  if (Array.isArray(json)) {
    const companion = new URL('repo.json', at).href
    if (at !== companion) {
      const info = await boundedFetch(companion, 128 * 1024).then(b => readIndex(b)).catch(() => null)
      meta = info?.meta
      if (info?.index_v2) json = info
    }
  }
  if (json?.meta && !json.index_v2 && !json.extensionList && !json.extensionListUrl) {
    meta = json.meta
    const legacyIndex = await firstIndex(['index.min.json','index.json'].map(path => new URL(path, at).href))
    at = legacyIndex.url
    json = legacyIndex.json
  }
  if (json?.index_v2) {
    meta = json.meta
    at = repositoryUrl(validLink(json.index_v2, at))
    json = readIndex(await boundedFetch(at, maxIndex))
  }
  if (json?.extensionListUrl && !json.extensionList) {
    at = validLink(json.extensionListUrl, at)
    const list = readIndex(await boundedFetch(at, maxIndex), true)
    json.extensionList = list.extensionList || list
  }
  const old = Array.isArray(json)
  if (old) json = { extensionList: legacy(json), name: meta?.name }
  if (!Array.isArray(json?.extensionList?.extensions)) throw new Error('This is not a Tachiyomi or Inkrail index.')
  const declared = normalizeKey(meta?.signingKeyFingerprint)
  let key = normalizeKey(json.signingKey) || declared
  if (declared && declared !== key) throw new Error('The repository and index disagree about the publisher.')
  const address = new URL(url)
  const fallback = address.hostname === 'raw.githubusercontent.com' ? address.pathname.split('/')[1] : address.hostname
  const name = String(json.name || meta?.name || fallback).trim().slice(0, 100) || address.hostname
  const badge = String(json.badgeLabel || meta?.shortName || '').trim().slice(0, 12) || name.slice(0, 4).toUpperCase()
  const known = url === publisher.index
  const repo: TachiRepo = known ? keiyoushi : { id: 'custom', name, badge, kind: 'tachiyomi', url: at, fingerprint: key }
  const items = parseCatalog({ signingKey: key, extensionList: json.extensionList }, repo)
  if (!key && old && items[0]?.apkUrl) {
    const first = items[0]
    key = await apkFingerprint(await boundedFetch(first.apkUrl!, 24 * 1024 * 1024), first.packageName, first.version)
  }
  if (!/^[\da-f]{64}$/.test(key)) throw new Error('Missing or invalid SHA-256 publisher fingerprint.')
  if (pinned && pinned !== key) throw new Error('The publisher changed. The previous catalog was kept.')
  const id = known ? 'kei' : createHash('sha256').update(url + '\n' + key).digest('hex').slice(0, 16)
  return { info: { ...repo, id, url, fingerprint: key, count: items.length }, items }
}
