import { createHash, randomBytes } from 'node:crypto'
import { copyFile, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join, relative, sep } from 'node:path'
import { createError } from 'h3'
import { baiduClient } from './baidu-client'
import { BaiduError } from './baidu-transport'
import { baiduDatabase, baiduSettings, fingerprint, sha256, stillMatches, uploadStamp } from './baidu-sync'
import { readStoredImage, storedMediaReference } from './archive-files'
import { dataRoot } from './storage'
import { readerMedia } from '../../shared/utils/reader-media'
import { archiveBackupExcluded, archiveStoredExcluded } from './archive-backup-policy'

type Client = ReturnType<typeof baiduClient>
type SavedLinks = { version: string, links: string[], expires: number }
const published = new Map<string, SavedLinks>()
const pending = new Map<string, Promise<string[]>>()

// Signed links are short lived, kept in process only, and scoped to the
// account, storage root and actual file version. Keep the cache bounded even
// during long reading sessions.
function reuse(key: string, version: string) {
  const entry = published.get(key)
  if (entry && entry.version === version && entry.expires > Date.now()) return entry.links
  published.delete(key)
}

async function resolveLinks(client: Client, key: string, remote: string, version: string) {
  const links = await client.directLinks(remote)
  published.set(key, { version, links, expires: Date.now() + 5 * 60_000 })
  if (published.size > 512) published.delete(published.keys().next().value!)
  return links
}

async function coalesce(key: string, run: () => Promise<string[]>) {
  const previous = pending.get(key)
  if (previous) return previous
  const task = run()
  pending.set(key, task)
  try { return await task } finally { pending.delete(key) }
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex')

function storageKey(root: string, path: string) {
  const key = relative(root, path).split(sep).join('/')
  if (!/^(library|archives|torrents)\//.test(key)) throw createError({ statusCode: 403, statusMessage: 'Outside download storage' })
  return key
}

// Separate the small link requests from the work of extracting archives or
// uploading files, so a slow upload cannot stall already-synced pages.
function pool(size: number) {
  const waiting: Array<() => void> = []
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (size > 0) size--
    else await new Promise<void>(resolve => waiting.push(resolve))
    try { return await fn() }
    finally {
      const next = waiting.shift()
      if (next) next()
      else size++
    }
  }
}
const publishing = pool(4)
const locating = pool(8)

async function publish(key: string, stamp: string, prepare: (work: string) => Promise<string>, immutable = false, client = baiduClient(), sourcePath = key) {
  const [account, settings] = await Promise.all([client.account(), baiduSettings()])
  if (!settings.cdn || settings.provider === 'r2') throw createError({ statusCode: 409, statusMessage: 'Delivery setting changed. Reload this page.' })
  const identity = JSON.stringify([dataRoot(), account, key])
  const cached = reuse(identity, stamp)
  if (cached) return cached
  return coalesce(JSON.stringify([identity, stamp]), async () => {
    const remote = '/inkrail-open/' + key
    const db = await baiduDatabase()
    try {
      const prior = db.prepare('SELECT stamp,digest FROM uploaded WHERE account=? AND path=?').get(account, key)
      if (prior?.stamp !== stamp) await publishing(async () => {
        if (!prior && (await baiduSettings()).paused) throw createError({ statusCode: 503, statusMessage: 'File awaits Baidu sync' })
        const work = immutable ? await mkdtemp(join(tmpdir(), 'inkrail-cdn-')) : ''
        try {
          const path = await prepare(work)
          if (basename(path) !== basename(key)) throw new Error('Unexpected upload filename')
          const digest = stamp.split(':')[3] || await sha256(path)
          if (digest !== prior?.digest) {
            const state = await baiduSettings()
            if (state.paused || !state.cdn) throw createError({ statusCode: 503, statusMessage: 'File awaits Baidu sync' })
            if (archiveBackupExcluded(sourcePath)) throw createError({ statusCode: 409, statusMessage: 'This file is kept offline.' })
            db.prepare('DELETE FROM uploaded WHERE account=? AND path=?').run(account, key)
            await client.upload(path, remote)
          }
          if (!immutable && !await stillMatches(path, stamp)) throw new Error('File changed during upload')
          db.prepare('INSERT OR REPLACE INTO uploaded VALUES(?,?,?,?)').run(account, key, stamp, digest)
        } finally { if (work) await rm(work, { recursive: true, force: true }) }
      })
    } finally { db.close() }
    return locating(() => resolveLinks(client, identity, remote, stamp))
  })
}

const speedFile = 'speedtest/download-16MiB.bin'
const speedBytes = 16 * 1024 * 1024
const preparingSpeedFile = new Map<string, Promise<void>>()

export async function baiduSpeedTestFile() {
  const client = baiduClient()
  const account = await client.account()
  const key = JSON.stringify([account, speedFile])
  const remote = '/inkrail-open/' + speedFile
  const preparing = { ready: false as const, url: null, urls: [] as string[], bytes: speedBytes }
  if (preparingSpeedFile.has(key)) return preparing
  try {
    const links = reuse(key, speedFile) || await coalesce(key, () => resolveLinks(client, key, remote, speedFile))
    return { ready: true as const, url: links[0]!, urls: links, bytes: speedBytes }
  } catch (error) {
    // Authentication, rate limiting and transient link failures are not proof
    // of a missing file. Never overwrite an existing probe on such errors.
    if (!(error instanceof BaiduError) || error.kind !== 'remote:31066') throw error
    if ((await baiduSettings()).paused) throw createError({ statusCode: 409, statusMessage: 'Resume sync to prepare the Baidu speed-test file.' })
    if (!preparingSpeedFile.has(key)) {
      const task = (async () => {
        const work = await mkdtemp(join(tmpdir(), 'inkrail-speed-'))
        try {
          const path = join(work, basename(speedFile))
          await writeFile(path, randomBytes(speedBytes))
          await client.upload(path, remote)
        } finally { await rm(work, { recursive: true, force: true }) }
      })().catch(() => console.error('[baidu] Speed-test file preparation failed')).finally(() => { preparingSpeedFile.delete(key) })
      preparingSpeedFile.set(key, task)
    }
    return preparing
  }
}

// Offline-only policy covers both scheduled backups and on-demand CDN uploads.
export async function storedCdnUrl(stored: string, poster = false) {
  return (await storedCdnLinks(stored, poster))[0]!
}

export async function storedCdnLinks(stored: string, poster = false) {
  const ref = storedMediaReference(stored)
  const key = storageKey(dataRoot(), ref.path)
  if (archiveBackupExcluded(key)) return []
  const client = baiduClient()
  let stamp: string
  try {
    storageKey(await realpath(dataRoot()), await realpath(ref.path))
    stamp = ref.archived ? await fingerprint(ref.path) : await uploadStamp(ref.path)
  } catch (error: any) {
    if (error.code !== 'ENOENT') throw error
    const account = await client.account()
    const db = await baiduDatabase()
    try {
      const receipt = db.prepare('SELECT stamp FROM uploaded WHERE account=? AND path=?').get(account, key)
      if (!receipt) throw createError({ statusCode: 404, statusMessage: 'No synced copy of this file' })
      stamp = String(receipt.stamp)
    } finally { db.close() }
  }
  const videoPoster = poster && readerMedia(ref.entry || ref.path)?.mediaType === 'video'
  if (!ref.archived && !videoPoster) return publish(key, stamp, async () => ref.path, false, client)
  const identity = hash(JSON.stringify([key, stamp, ref.entry, videoPoster]))
  const name = identity + (videoPoster ? '.jpg' : extname(ref.entry).toLowerCase())
  return publish('cdn/media/' + name, identity, async work => {
    const target = join(work, name)
    if (poster) await writeFile(target, (await readStoredImage(stored)).body)
    else {
      const { playableMediaPath } = await import('./reader-media')
      await copyFile(await playableMediaPath(stored), target)
    }
    return target
  }, true, client, key)
}

export async function sourceCdnUrl(identity: string, url: string, load: () => Promise<Buffer>) {
  const digest = hash(JSON.stringify([identity, url]))
  const extension = extname(new URL(url).pathname).toLowerCase()
  const name = digest + (/^\.(jpg|jpeg|webp|avif|gif|png)$/.test(extension) ? extension : '.img')
  return (await publish('cdn/sources/' + name, digest, async work => {
    const path = join(work, name)
    await writeFile(path, await load())
    return path
  }, true))[0]!
}

export async function libraryCoverCdnUrl(stored: string) {
  if (archiveStoredExcluded(stored)) return null
  const ref = storedMediaReference(stored)
  let stamp: string
  try {
    storageKey(await realpath(dataRoot()), await realpath(ref.path))
    stamp = await fingerprint(ref.path)
  } catch (error: any) {
    if (error.code !== 'ENOENT') throw error
    return storedCdnUrl(stored, true)
  }
  const version = hash(JSON.stringify(['cover-384-v1', storageKey(dataRoot(), ref.path), ref.entry, stamp]))
  const name = version + '.webp'
  try {
    const links = await publish('cdn/covers/' + name, version, async work => {
      const sharp = (await import('sharp')).default
      const image = await readStoredImage(stored)
      const path = join(work, name)
      await sharp(image.body).rotate().resize({ width: 384, height: 576, fit: 'inside', withoutEnlargement: true }).webp({ quality: 76 }).toFile(path)
      return path
    }, true, undefined, storageKey(dataRoot(), ref.path))
    return links[0]!
  } catch (error: any) {
    if (error.statusCode !== 503) throw error
    return storedCdnUrl(stored, true)
  }
}
