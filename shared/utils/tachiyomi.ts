export const tachiyomiPublisher = {
  name: 'Keiyoushi', badge: 'KEI', index: 'https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.json',
  signingKey: '9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2'
} as const

export type ExtensionSource = {
  id: string, language: string, name: string, homeUrl: string, latest?: boolean, configurable?: boolean
}
export type TachiPackage = {
  name: string, packageName: string, version: string, versionCode: number, rating: 'ADULT' | 'MIXED' | 'SAFE',
  iconUrl: string, sources: ExtensionSource[]
}
export type TachiOrigin = { repoId: string, repository: string, repoBadge: string, publisher: string }
export const initialOrigin: TachiOrigin = { repoId: 'kei', repository: tachiyomiPublisher.name, repoBadge: tachiyomiPublisher.badge, publisher: tachiyomiPublisher.signingKey }
export type AdapterPackage = { sha256: string, entry: string, format: 'apk' | 'jar' }
export type InstalledTachi = TachiPackage & { adapter?: AdapterPackage, selected: string[], enabled: boolean, origin?: TachiOrigin }
export const extensionReference = /^[1-9]\d{0,18}$/
export function bridgeId(id: string, repoId = 'kei') { return 'tachi-' + repoId + '.' + id }
export function isBridgeSource(id: string) { return /^tachi-(?:kei|[a-f0-9]{16})\.[1-9]\d{0,18}$/.test(id) }
export function bridgeRepository(id: string) {
  if (!isBridgeSource(id)) throw new Error('Invalid source identifier.')
  return id.slice(6, id.indexOf('.'))
}
export function sourceLanguage(value?: string) {
  if (!value || ['unknown', 'und', 'mul', 'all', 'multilingual', 'other'].includes(value.toLowerCase())) return 'Multi'
  if (value.length > 3 && !value.includes('-')) return value
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(value) || value } catch { return value }
}
export function sourceOrder(a: {name: string, repository?: string, language?: string}, b: {name: string, repository?: string, language?: string}) {
  const normalize = (s: string) => s.toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, '')
  return normalize(a.name).localeCompare(normalize(b.name)) ||
    (a.repository || '').localeCompare(b.repository || '') || (a.language || '').localeCompare(b.language || '')
}
