import { tachiyomiPublisher } from './tachiyomi'

export const publicInkrail = {
  name: 'Inkrail sources',
  index: 'https://raw.githubusercontent.com/castrix/inkrail-sources/main/repository/index.json',
  fingerprint: 'cfc683ef1fc8e8504bbdb899ba839116eb6deb120b7aa07e18ca91bf1f624436'
}
export const repoPresets = [
  { kind: 'tachiyomi', name: tachiyomiPublisher.name, index: tachiyomiPublisher.index },
  { kind: 'inkrail', name: publicInkrail.name, index: publicInkrail.index }
] as const
export type RepoKind = 'tachiyomi' | 'inkrail'
export interface RepositoryInfo {
  id: string
  kind: RepoKind
  name: string
  badge: string
  url: string
  fingerprint: string
  count: number
  updated?: number
  updates?: number
}
export interface RepositoryList {
  owner: boolean
  items: RepositoryInfo[]
}

export function repoLabel(kind: RepoKind) {
  return kind === 'inkrail' ? 'Inkrail' : 'Tachiyomi'
}

export function repositoryUrl(input: string) {
  let value = input.trim()
  if (!value) throw new Error('Paste a repository URL.')
  if (/^(?:mihon|tachiyomi|tachimanga):\/\//i.test(value) || /^https?:\/\/[^/?]+\/add-repo\?/i.test(value)) {
    value = new URL(value).searchParams.get('url')?.trim() || ''
  }
  if (!value || value.length > 2048 || /\s/.test(value)) throw new Error('Enter a valid repository URL.')
  if (!/^[a-zA-Z][\w+.-]*:\/\//.test(value)) value = 'https://' + value
  const url = new URL(value)
  if (url.username || url.password || (url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('Use HTTPS without account credentials.')
  }
  url.hash = ''
  if (url.hostname === 'github.com') {
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts.length === 2 && parts.join('/').toLowerCase() === 'castrix/inkrail-sources') return publicInkrail.index
    if (parts.length === 2) parts.push('raw', 'repo', 'index.pb')
    if (['raw', 'blob'].includes(parts[2]) && parts.length >= 5) {
      parts.splice(2, 1)
      url.hostname = 'raw.githubusercontent.com'
      url.pathname = '/' + parts.join('/')
    }
  }
  if (url.hostname === 'raw.githubusercontent.com') {
    url.pathname = url.pathname.replace('/refs/heads/', '/')
    url.searchParams.delete('raw')
    if (/^\/keiyoushi\/extensions\/repo\/(index(?:\.min)?\.json|repo\.json|index\.pb)$/i.test(url.pathname)) return tachiyomiPublisher.index
    if (url.pathname.toLowerCase() === new URL(publicInkrail.index).pathname) return publicInkrail.index
  }
  return url.href
}
