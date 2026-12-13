import { sourceLanguage, type ExtensionSource } from './tachiyomi'

export type BrowseTab = 'sources' | 'extensions' | 'migrate'
export interface BrowseItem {
  id: string
  name: string
  language: string
  icon?: string
  iconUrl?: string
  version?: string
  extensionId?: string
  contentWarning?: string
  contentRating?: string
  mediaType?: string
  repository: string
  repoBadge: string
  publisher?: string
  publisherId?: string
  repoId?: string
  builtIn?: boolean
  bridge?: boolean
  enabled?: boolean
  update?: string
  detached?: boolean
  configurable?: boolean
  packageName?: string
  sources?: ExtensionSource[]
  selected?: string[]
}
export interface BrowseSummary {
  sources: BrowseItem[]
  installed: BrowseItem[]
  available: BrowseItem[]
  owner: boolean
  runtime: boolean
  catalogUpdated?: number
  repositories: { id?: string; name: string; fingerprint: string }[]
}
export interface BrowseCatalog {
  entries: BrowseItem[]
  total: number
  page: number
  more: boolean
  languages: string[]
  stale: boolean
  updated: number
}
export function languageCode(lang: string | undefined) {
  if (!lang || ['all', 'unknown', 'mul', 'und', 'multilingual', 'other', 'multi'].includes(lang.toLowerCase())) return 'all'
  if (lang.toLowerCase() === 'english') return 'en'
  if (lang.toLowerCase() === 'indonesian') return 'id'
  return lang
}
const languages = new Map<string, { id: string, label: string, native: string }>()
export function languageRow(code: string) {
  const id = languageCode(code)
  const cached = languages.get(id)
  if (cached) return cached
  const label = sourceLanguage(id)
  let native = label
  if (id !== 'all') {
    try { native = new Intl.DisplayNames([id], { type: 'language' }).of(id) || label }
    catch { /* Some legacy language names have no locale. */ }
  }
  const row = { id, label, native }
  languages.set(id, row)
  return row
}

// Filters group scripts and regions. Source labels keep their precise locale.
export function filterLanguage(lang: string | undefined) {
  const code = languageCode(lang)
  return /^(?:zh(?:[-_].+|cn|tw|hk|hans|hant)?|zho|chi|chinese|simplified chinese|traditional chinese)$/i.test(code) ? 'zh' : code
}
export function filterLanguages(codes: string[]) {
  return [...new Set(codes.map(filterLanguage))]
}
export function languageOptions(codes: string[]) {
  return filterLanguages(codes).map(languageRow).sort((a, b) =>
    a.id === 'all' ? -1 : b.id === 'all' ? 1 : a.label.localeCompare(b.label, 'en'))
}
export function matchesLanguage(item: Pick<BrowseItem, 'language' | 'sources'>, selected: string[]) {
  return !selected.length || selected.includes(filterLanguage(item.language)) ||
    !!item.sources?.some(source => selected.includes(filterLanguage(source.language)))
}
export function matchesBrowseQuery(item: BrowseItem, query: string) {
  const q = query.trim().toLowerCase()
  return !q || [item.name, item.id, item.repository, item.repoBadge, item.mediaType, languageRow(item.language).label]
    .some(value => value?.toLowerCase().includes(q))
}
export function preferredVariants(item: BrowseItem, selected: string[], locale: string) {
  if (item.selected?.length) return [...item.selected]
  const choices = item.sources || []
  const filters = filterLanguages(selected)
  const matches = filters.length ? choices.filter(s => filters.includes(filterLanguage(s.language))) : []
  if (matches.length) return matches.map(s => s.id)
  const preferred = [locale, locale.split('-')[0], 'en', 'id', 'all']
    .map(code => choices.find(s => languageCode(s.language) === code)).find(Boolean)
  const first = preferred || choices[0]
  return first ? [first.id] : []
}
export function itemKey(item: BrowseItem) {
  return (item.repoId || item.publisher || item.repository) + '/' + item.id
}
