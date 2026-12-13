import { invalidateSource } from '../source-revisions'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { bridgeId, initialOrigin, type InstalledTachi, type ExtensionSource } from '../../../shared/utils/tachiyomi'
import { writeAtomic } from '../storage'
import { boundedFetch, savedListing, tachiRepositories, refreshTachiRepository } from './catalog'
import { adapterRequest, installPackage, retirePackage, runtimeRoot } from './runtime'

const file = () => resolve(runtimeRoot(), 'installed.json')
let saved: InstalledTachi[] | undefined
let mutations: Promise<void> = Promise.resolve()

export async function installedTachi(): Promise<InstalledTachi[]> {
  if (saved) return saved
  try { return saved = JSON.parse(await readFile(file(), 'utf8')) as InstalledTachi[] }
  catch (error: any) {
    if (error.code === 'ENOENT') return saved = []
    throw error
  }
}

export function manifestFor(pkg: InstalledTachi, source: ExtensionSource, repos: Awaited<ReturnType<typeof tachiRepositories>>) {
  const original = pkg.origin || initialOrigin
  const current = repos.find(r => r.id === original.repoId)
  const origin = current ? { ...original, repository: current.name, repoBadge: current.badge } : original
  return {
    ...origin, id: bridgeId(source.id, origin.repoId), name: source.name, version: pkg.version, mediaType: 'MANGA', language: source.language, sourceLanguage: source.language,
    contentRating: pkg.rating === 'SAFE' ? 'SAFE' : 'ADULT', contentWarning: pkg.rating, extensionId: pkg.packageName,
    iconUrl: pkg.iconUrl, icon: source.name.slice(0, 2).toUpperCase(),
    capabilities: ['browse', 'search', 'pages'], configurable: source.configurable, bridge: true,
    filters: source.latest ? [{ key: 'sort', type: 'select', label: 'Order', options: ['Popular', 'Latest'], default: 'Popular' }] : []
  }
}
export async function bridgeSources() {
  const [installed, repos] = await Promise.all([installedTachi(), tachiRepositories()])
  return installed.flatMap(pkg => pkg.enabled ? pkg.sources.filter(s => pkg.selected.includes(s.id)).map(s => manifestFor(pkg, s, repos)) : [])
}

export async function installedSource(id: string, includeHidden = false) {
  for (const pkg of await installedTachi()) {
    const source = pkg.sources.find(s => bridgeId(s.id, pkg.origin?.repoId) === id)
    if (source && (includeHidden || (pkg.enabled && pkg.selected.includes(source.id)))) return { pkg, source }
  }
  throw Object.assign(new Error('This source is unavailable. Install or enable it in Browse.'), { code: 'SOURCE_UNAVAILABLE', statusCode: 503 })
}

export type TachiAction = {
  action: 'install' | 'remove' | 'configure' | 'enable' | 'disable'
  repoId?: string
  packageName: string
  version?: string
  selected?: string[]
}

function selection(available: ExtensionSource[], requested: string[]) {
  const selected = [...new Set(requested)]
  const ids = new Set(available.map(s => s.id))
  if (!selected.length || selected.some(id => !ids.has(id))) throw new Error('Choose at least one available source language.')
  return selected
}

export function manageTachi(input: TachiAction) {
  const task = mutations.then(async () => {
    const list = await installedTachi()
    const repoId = input.repoId || 'kei'
    const same = (pkg: InstalledTachi) => (pkg.origin || initialOrigin).repoId === repoId
    const old = list.find(p => same(p) && p.packageName === input.packageName)
    const others = list.filter(p => p !== old)
    if (!old && input.action !== 'install') throw new Error('Extension is not installed.')
    if (input.action === 'install') {
      const repo = (await tachiRepositories()).find(r => r.id === repoId)
      if (!repo) throw new Error('The repository was removed. Add it again to install updates.')
      const catalog = await savedListing(repo) || await refreshTachiRepository(repoId)
      const release = catalog.items.find(p => p.packageName === input.packageName)
      if (!release || release.version !== input.version) throw new Error('Package changed. Refresh and confirm the current version.')
      if (old && old.versionCode > release.versionCode) throw new Error('An older package cannot replace an installed version.')
      const { jarUrl, apkUrl, ...details } = release
      const origin = { repoId, repository: repo.name, repoBadge: repo.badge, publisher: repo.fingerprint }
      if (old && (old.origin || initialOrigin).publisher !== repo.fingerprint) throw new Error('The publisher has changed.')
      const selected = selection(details.sources, input.selected || old?.selected || [])
      if (others.some(pkg => same(pkg) && pkg.sources.some(s => details.sources.some(t => t.id === s.id)))) {
        throw new Error('This extension reuses an existing source ID. The installed source was kept.')
      }
      const url = jarUrl || apkUrl
      if (!url) throw new Error('Missing extension download.')
      const bytes = await boundedFetch(url, 24 * 1024 * 1024)
      const candidate = { ...details, origin, selected, enabled: old?.enabled ?? true }
      const adapter = await installPackage(bytes,jarUrl ? 'jar' : 'apk',candidate)
      const prepared = { ...candidate, adapter }
      try {
        const loaded = await adapterRequest<{ id: string, name: string, lang: string, homeUrl: string, latest: boolean, configurable: boolean }[]>(prepared, 'list')
        const sources = details.sources.flatMap(source => {
          const found = loaded.find(item => item.id === source.id)
          return found ? [{ ...source, homeUrl: found.homeUrl || source.homeUrl, latest: !!found.latest, configurable: !!found.configurable }] : []
        })
        if (!sources.length || !selected.every(id => sources.some(s => s.id === id))) {
          throw new Error('This package did not provide the selected sources in the Inkrail adapter.')
        }
        if (!(await tachiRepositories()).some(r => r.id === repo.id && r.fingerprint === repo.fingerprint)) throw new Error('Repository removed.')
        others.push({ ...prepared, sources })
      } catch (error) {
        if (old?.adapter?.sha256 !== adapter.sha256) await retirePackage(prepared, true)
        throw error
      }
    } else if (input.action === 'configure') {
      others.push({ ...old!, selected: selection(old!.sources, input.selected || []) })
    } else if (input.action !== 'remove') {
      others.push({ ...old!, enabled: input.action === 'enable' })
    }
    await writeAtomic(file(), JSON.stringify(others))
    saved = others
    const next = others.find(pkg => same(pkg) && pkg.packageName === input.packageName)
    if (old && (old.adapter?.sha256 !== next?.adapter?.sha256 || !next?.enabled)) {
      await retirePackage(old, old.adapter?.sha256 !== next?.adapter?.sha256)
    }
    if (next && !next.enabled) await retirePackage(next)
    const touched = new Set([...(old?.sources || []), ...(next?.sources || [])].map(s => bridgeId(s.id, repoId)))
    for (const id of touched) invalidateSource(id)
  })
  mutations = task.catch(() => {})
  return task
}
