import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { dataRoot } from './storage'

const labels = new Map<string, Promise<string>>()
async function previousName(publisher: string): Promise<string> {
  if (!/^[a-f0-9]{64}$/.test(publisher)) return ''
  const path = resolve(dataRoot(), 'settings/source-origins', publisher + '.json')
  if (!labels.has(path)) labels.set(path, readFile(path, 'utf8').then(json => String(JSON.parse(json).name)).catch(() => ''))
  return labels.get(path)!
}
export async function nativeOrigin(item: any, repositories: any[]) {
  const repo = repositories.find(r => r.fingerprint === item.publisher)
  const repository: string = repo?.name || item.repositoryName || await previousName(item.publisher) || 'Publisher ' + item.publisher.slice(0, 8)
  const repoBadge = repository === 'Inkrail sources' ? 'Inkrail' : repository === 'Inkrail local sources' ? 'Local' : repository
  return { repository, repoBadge, extensionId: item.manifest.id, publisherId: item.publisher.slice(0, 8), detached: !repo }
}
export const archiveSource = {
  id: 'archive', name: 'Archive Collection', icon: 'ZIP', mediaType: 'MANGA', contentRating: 'SAFE', language: 'und',
  capabilities: ['pages'], builtIn: true, repository: 'Built into Inkrail', repoBadge: 'Built-in'
}
export async function nativeSources(list: any) {
  return Promise.all(list.installed.filter((item: any) => item.enabled).map(async (item: any) => ({
    ...item.manifest, ...await nativeOrigin(item, list.repositories)
  })))
}
