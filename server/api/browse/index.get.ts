import type { BrowseItem } from '../../../shared/utils/browse'
import { extensionManager } from '../../services/extensions'
import { nativeOrigin, archiveSource } from '../../services/source-origin'
import { installedTachi, manifestFor } from '../../services/tachiyomi/registry'
import { savedCatalog, tachiRepositories } from '../../services/tachiyomi/catalog'
import { runtimeAvailable } from '../../services/tachiyomi/runtime'
import { isOwner } from '../../utils/auth'
import { initialOrigin } from '../../../shared/utils/tachiyomi'

function newer(a: string, b: string) {
  return a.localeCompare(b, 'en', { numeric: true }) > 0
}

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const [native, installed, runtime, repos] = await Promise.all([
    extensionManager().list(), installedTachi(), runtimeAvailable(), tachiRepositories()
  ])
  const catalog = installed.length ? await savedCatalog() : undefined
  const items = await Promise.all(native.installed.map(async (pkg: any) => {
    const { name, id, version, icon, language, contentRating, mediaType } = pkg.manifest
    const origin = await nativeOrigin(pkg, native.repositories)
    const release = native.repositories.find((r: any) => r.fingerprint === pkg.publisher)?.packages.find((p: any) => p.manifest.id === id)
    const update = release && newer(release.manifest.version, version) ? release.manifest.version : undefined
    const configurable = !!pkg.manifest.settings?.length || pkg.manifest.capabilities.includes('browser')
    return { ...origin, id, name, version, icon, language, mediaType, contentRating, enabled: pkg.enabled, update, publisher: pkg.publisher, configurable }
  }))
  const available = native.repositories.flatMap((r: any) => r.packages.flatMap(({ manifest: m }: any) => {
    if (native.installed.some((p: any) => p.manifest.id === m.id)) return []
    return [{ id: m.id, name: m.name, version: m.version, language: m.language, contentRating: m.contentRating,
      icon: m.icon, mediaType: m.mediaType, repository: r.name, repoBadge: r.name === 'Inkrail sources' ? 'Inkrail' : r.name, publisher: r.fingerprint }]
  }))
  const bridge = installed.map(pkg => {
    const { adapter, ...details } = pkg
    const original = pkg.origin || initialOrigin
    const repo = repos.find(r => r.id === original.repoId)
    const release = catalog?.items.find(p => p.origin.repoId === original.repoId && p.packageName === pkg.packageName)
    return {
      ...details, ...original, id: pkg.packageName, bridge: true, contentRating: pkg.rating === 'ADULT' ? 'ADULT' : pkg.rating,
      detached: !repo, repository: repo?.name || original.repository, repoBadge: repo?.badge || original.repoBadge, language: pkg.sources.length > 1 ? 'all' : pkg.sources[0]?.language,
      update: release && (release.versionCode > pkg.versionCode || (!adapter && release.versionCode === pkg.versionCode)) ? release.version : undefined
    }
  })
  const sources: BrowseItem[] = native.installed.flatMap((pkg: any, i: number) => pkg.enabled ? [{
    ...items[i], extensionId: pkg.manifest.id, filters: pkg.manifest.filters
  }] : [])
  for (const pkg of installed) {
    if (!pkg.enabled) continue
    const selected = new Set(pkg.selected)
    for (const source of pkg.sources) if (selected.has(source.id)) sources.push(manifestFor(pkg, source, repos))
  }
  sources.push(archiveSource)
  return { sources, catalogUpdated: catalog?.updated, owner: isOwner(event), runtime, available, installed: [...items, ...bridge], repositories: [...native.repositories, ...repos].map((r: any) => ({ id: r.id || r.fingerprint, name: r.name, fingerprint: r.fingerprint })) }
})
