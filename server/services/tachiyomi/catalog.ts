import { readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { writeAtomic } from '../storage'
import { runtimeRoot } from './runtime'
import { inspectIndex, parseCatalog, type Release, type TachiRepo } from './repository-index'
import type { TachiOrigin } from '../../../shared/utils/tachiyomi'
import { repositoryUrl } from '../../../shared/utils/repositories'

export { parseCatalog, boundedFetch, type Release } from './repository-index'

type Listing = { updated: number, items: Release[] }
type Catalog = { updated: number, items: (Release & { origin: TachiOrigin })[], stale: boolean }
const maxAge = 6 * 60 * 60_000
const current = new Map<string, Listing>()
const retryAfter = new Map<string, number>()
const fetching = new Map<string, Promise<Listing>>()
const registryPath = () => resolve(runtimeRoot(), 'repositories.json')
const catalogPath = (id: string) => {
  if (!/^(kei|[a-f0-9]{16})$/.test(id)) throw new Error('Unknown repository.')
  return resolve(runtimeRoot(), 'catalogs', id + '.json')
}
let repositories: TachiRepo[] | undefined
let changes: Promise<void> = Promise.resolve()

function mutate<T>(fn: () => Promise<T>) {
  const result = changes.then(fn)
  changes = result.then(() => {}, () => {})
  return result
}

export async function tachiRepositories(): Promise<TachiRepo[]> {
  if (repositories) return repositories
  try {
    const data = JSON.parse(await readFile(registryPath(), 'utf8'))
    if (!Array.isArray(data)) throw new Error('Invalid repository registry.')
    return repositories ||= data
  } catch (error: any) {
    // A missing registry and an explicitly empty registry both mean no subscriptions.
    // An installed package can still carry its publisher identity while disconnected.
    if (error.code === 'ENOENT') return repositories ||= []
    throw error
  }
}

export async function savedListing(repo: TachiRepo): Promise<Listing | undefined> {
  const live = current.get(repo.id)
  if (live) return live
  try {
    const data = JSON.parse(await readFile(catalogPath(repo.id), 'utf8'))
    if (data.fingerprint !== repo.fingerprint || !Array.isArray(data.items)) return
    current.set(repo.id, { updated: Number(data.updated), items: data.items })
  } catch {
    if (repo.id !== 'kei') return
    try {
      const data = JSON.parse(await readFile(resolve(runtimeRoot(), 'catalog.json'), 'utf8'))
      current.set(repo.id, { updated: Number(data.updated), items: parseCatalog(data.body) })
    } catch { return }
  }
  return current.get(repo.id)
}

async function cache(repo: TachiRepo, items: Release[]) {
  const listing = { updated: Date.now(), items }
  await writeAtomic(catalogPath(repo.id), JSON.stringify({ ...listing, fingerprint: repo.fingerprint }))
  retryAfter.delete(repo.id)
  current.set(repo.id, listing)
  return listing
}

export async function addTachiRepository(input: string, fingerprint: string) {
  const url = repositoryUrl(input)
  const before = await tachiRepositories()
  if (before.some(r => r.url === url)) throw new Error('This repository has already been added.')
  const { info, items } = await inspectIndex(url, fingerprint)
  if (info.kind !== 'tachiyomi' || info.fingerprint !== fingerprint) throw new Error('Repository changed. Review it again.')
  return mutate(async () => {
    const list = await tachiRepositories()
    if (list.some(r => r.id === info.id || r.url === info.url)) throw new Error('This repository has already been added.')
    const { count, ...repo } = info
    const updated = [...list, repo]
    await cache(repo, items)
    await writeAtomic(registryPath(), JSON.stringify(updated))
    repositories = updated
    return info
  })
}

export function removeTachiRepository(id: string) {
  return mutate(async () => {
    const list = await tachiRepositories()
    if (!list.some(r => r.id === id)) throw new Error('Repository no longer exists.')
    const updated = list.filter(r => r.id !== id)
    await writeAtomic(registryPath(), JSON.stringify(updated))
    repositories = updated
    current.delete(id)
    retryAfter.delete(id)
    await rm(catalogPath(id), { force: true }).catch(() => {})
  })
}

export async function refreshTachiRepository(id: string): Promise<Listing> {
  const repo = (await tachiRepositories()).find(r => r.id === id)
  if (!repo) throw new Error('Repository no longer exists.')
  const prior = fetching.get(id)
  if (prior) return prior
  const request = inspectIndex(repo.url, repo.fingerprint).then(({ info, items }) => mutate(async () => {
    if (!(await tachiRepositories()).includes(repo)) throw new Error('Repository no longer exists.')
    if (info.kind !== 'tachiyomi' || info.id !== repo.id) throw new Error('Repository changed. The last catalog was kept.')
    const listing = await cache(repo, items)
    if (info.name !== repo.name || info.badge !== repo.badge) {
      const list = (await tachiRepositories()).map(r => r === repo ? { ...r, name: info.name, badge: info.badge } : r)
      await writeAtomic(registryPath(), JSON.stringify(list))
      repositories = list
    }
    return listing
  })).catch(error => {
    if (repositories?.includes(repo)) retryAfter.set(id, Date.now() + 2 * 60_000)
    throw error
  }).finally(() => { fetching.delete(id) })
  fetching.set(id, request)
  return request
}

// The merged list is immutable and can be reused across paging, filtering and search.
// A stale but usable catalog must never make browsing wait for its publisher.
let merged: { list: TachiRepo[], listings: (Listing | undefined)[], data: Catalog } | undefined

async function catalogs(mode: 'saved' | 'open' | 'refresh'): Promise<Catalog> {
  const list = await tachiRepositories()
  const listings = await Promise.all(list.map(async repo => {
    const cached = await savedListing(repo)
    if (mode === 'saved') return cached
    if (mode === 'open') {
      if (cached && Date.now() - cached.updated < maxAge) return cached
      if ((retryAfter.get(repo.id) || 0) > Date.now()) return cached
      if (cached) {
        void refreshTachiRepository(repo.id).catch(() => {})
        return cached
      }
    }
    try { return await refreshTachiRepository(repo.id) }
    catch (err) {
      if (mode === 'refresh') throw err
      return cached
    }
  }))
  const active = await tachiRepositories()
  if (list !== active) return catalogs('saved')
  const stale = list.some(r => retryAfter.has(r.id))
  if (merged?.list === list && listings.every((value,i) => value === merged!.listings[i])) {
    if (stale && !merged.data.items.length && mode === 'open') throw new Error('No cached catalogs available.')
    return { ...merged.data, stale }
  }
  const data: Catalog = { updated: 0, items: [], stale }
  for (const [index, listing] of listings.entries()) {
    const repo = list[index]
    if (!repo || !listing) continue
    data.updated = Math.max(data.updated, listing.updated)
    const origin = { repoId: repo.id, repository: repo.name, repoBadge: repo.badge, publisher: repo.fingerprint }
    for (const item of listing.items) data.items.push({ ...item, origin })
  }
  if (stale && !data.items.length && mode === 'open') throw new Error('No cached catalogs available.')
  if (list.length > 1) data.items.sort((a,b) => a.name.localeCompare(b.name) || a.origin.repository.localeCompare(b.origin.repository))
  merged = { list, listings, data }
  return data
}
export const savedCatalog = () => catalogs('saved')
export const getCatalog = (force = false) => catalogs(force ? 'refresh' : 'open')
