import type { RepositoryInfo } from '../../../shared/utils/repositories'
import { initialOrigin } from '../../../shared/utils/tachiyomi'
import { extensionManager } from '../../services/extensions'
import { installedTachi } from '../../services/tachiyomi/registry'
import { savedListing, tachiRepositories } from '../../services/tachiyomi/catalog'
import { isOwner } from '../../utils/auth'

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const owner = isOwner(event)
  const [native, repos, installed] = await Promise.all([extensionManager().list(), tachiRepositories(), installedTachi()])
  const items: RepositoryInfo[] = await Promise.all(repos.map(async repo => {
    const listing = await savedListing(repo)
    const versions = new Map((listing?.items || []).map(item => [item.packageName, item.versionCode]))
    const updates = installed.filter(pkg => (pkg.origin || initialOrigin).repoId === repo.id &&
      (versions.get(pkg.packageName) || 0) > pkg.versionCode).length
    return { ...repo, updated: listing?.updated, count: versions.size, updates }
  }))
  for (const repo of native.repositories) {
    const updates = native.installed.filter((pkg: any) => {
      if (pkg.publisher !== repo.fingerprint) return false
      const release = repo.packages.find((p: any) => p.manifest.id === pkg.manifest.id)
      return release && release.manifest.version.localeCompare(pkg.manifest.version, 'en', { numeric: true }) > 0
    }).length
    items.push({ id: repo.fingerprint, name: repo.name, badge: 'Inkrail', url: repo.url, kind: 'inkrail',
      fingerprint: repo.fingerprint, updated: repo.updated, count: repo.packages.length, updates })
  }
  return { owner, items: owner ? items : items.map(r => ({ ...r, url: '', fingerprint: '' })) }
})
