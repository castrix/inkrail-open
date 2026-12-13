import { createHash, randomBytes } from 'node:crypto'
import { copyFile, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join, relative, sep } from 'node:path'
import { createError, sendRedirect, setHeader, type H3Event } from 'h3'
import { baiduClient } from './baidu-client'
import { baiduDatabase, baiduSettings, fingerprint, sha256 } from './baidu-sync'
import { readStoredImage, storedMediaReference } from './archive-files'
import { dataRoot } from './storage'
import { readerMedia } from '../../shared/utils/reader-media'

const pending = new Map<string, Promise<string>>()
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

function storageKey(root: string, path: string) {
  const key = relative(root, path).split(sep).join('/')
  if (!/^(library|archives|torrents)\//.test(key)) throw createError({ statusCode: 403, statusMessage: 'Outside download storage' })
  return key
}

// Limit simultaneous CLI processes and archive extractions on gallery pages.
const waiting: Array<() => void> = []
let available = 4
async function acquire() {
  if (available) available--
  else await new Promise<void>(resolve => waiting.push(resolve))
}
function release() {
  const next = waiting.shift()
  if (next) next()
  else available++
}

async function publish(key: string, stamp: string, prepare: (work: string) => Promise<string>, immutable = false) {
  const identity = JSON.stringify([key, stamp])
  const existing = pending.get(identity)
  if (existing) return existing
  const task = (async () => {
    await acquire()
    const setting = await baiduSettings()
    if (!setting.cdn) throw createError({ statusCode: 409, statusMessage: 'Delivery setting changed. Reload this page.' })
    const client = baiduClient()
    const account = await client.account()
    const db = await baiduDatabase()
    let work: string | undefined
    try {
      const remote = '/inkrail-open/' + key
      const prior = db.prepare('SELECT stamp,digest FROM uploaded WHERE account=? AND path=?').get(account, key)
      if (prior?.stamp !== stamp) {
        if (!prior && (await baiduSettings()).paused) throw createError({ statusCode: 503, statusMessage: 'File awaits Baidu sync' })
        work = await mkdtemp(join(tmpdir(), 'inkrail-cdn-'))
        const path = await prepare(work)
        if (basename(path) !== basename(key)) throw new Error('Unexpected upload filename')
        const digest = await sha256(path)
        if (digest !== prior?.digest) {
          if ((await baiduSettings()).paused) throw createError({ statusCode: 503, statusMessage: 'File awaits Baidu sync' })
          db.prepare('DELETE FROM uploaded WHERE account=? AND path=?').run(account, key)
          await client.upload(path, remote)
        }
        if (!immutable && await fingerprint(path) !== stamp) throw new Error('File changed during upload')
        db.prepare('INSERT OR REPLACE INTO uploaded VALUES(?,?,?,?)').run(account, key, stamp, digest)
      }
      return await client.directLink(remote)
    } finally {
      db.close()
      if (work) await rm(work, { recursive: true, force: true })
    }
  })().finally(release)
  pending.set(identity, task)
  try { return await task } finally { pending.delete(identity) }
}

const speedFile = 'speedtest/download-16MiB.bin'
const speedBytes = 16 * 1024 * 1024
let preparingSpeedFile: Promise<void> | undefined

export async function baiduSpeedTestFile() {
  const client = baiduClient()
  await client.account()
  try {
    return { ready: true as const, url: await client.directLink('/inkrail-open/' + speedFile), bytes: speedBytes }
  } catch {
    if (!preparingSpeedFile) {
      if ((await baiduSettings()).paused) throw createError({ statusCode: 503, statusMessage: 'Resume sync to prepare the Baidu speed-test file.' })
      preparingSpeedFile = (async () => {
        const work = await mkdtemp(join(tmpdir(), 'inkrail-speed-'))
        try {
          const path = join(work, basename(speedFile))
          await writeFile(path, randomBytes(speedBytes))
          await client.upload(path, '/inkrail-open/' + speedFile)
        } finally { await rm(work, { recursive: true, force: true }) }
      })().catch(() => console.error('[baidu] Speed-test file preparation failed')).finally(() => { preparingSpeedFile = undefined })
    }
    return { ready: false as const, url: null, bytes: speedBytes }
  }
}

export async function storedCdnUrl(stored: string, poster = false) {
  const ref = storedMediaReference(stored)
  const key = storageKey(dataRoot(), ref.path)
  let stamp: string
  try {
    storageKey(await realpath(dataRoot()), await realpath(ref.path))
    stamp = await fingerprint(ref.path)
  } catch (error: any) {
    if (error.code !== 'ENOENT') throw error
    const account = await baiduClient().account()
    const db = await baiduDatabase()
    try {
      const receipt = db.prepare('SELECT stamp FROM uploaded WHERE account=? AND path=?').get(account, key)
      if (!receipt) throw createError({ statusCode: 404, statusMessage: 'No synced copy of this file' })
      stamp = String(receipt.stamp)
    } finally { db.close() }
  }
  const videoPoster = poster && readerMedia(ref.entry || ref.path)?.mediaType === 'video'
  if (!ref.archived && !videoPoster) return publish(key, stamp, async () => ref.path)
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
  }, true)
}

export async function sourceCdnUrl(identity: string, url: string, load: () => Promise<Buffer>) {
  const digest = hash(JSON.stringify([identity, url]))
  const extension = extname(new URL(url).pathname).toLowerCase()
  const name = digest + (/^\.(jpg|jpeg|webp|avif|gif|png)$/.test(extension) ? extension : '.img')
  return publish('cdn/sources/' + name, digest, async work => {
    const path = join(work, name)
    await writeFile(path, await load())
    return path
  }, true)
}

const coverLinks = new Map<string, { url: string, until: number }>()
export async function libraryCoverCdnUrl(stored: string) {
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
  const account = await baiduClient().account()
  const cacheKey = account + ':' + version
  const cached = coverLinks.get(cacheKey)
  if (cached && cached.until > Date.now()) return cached.url
  try {
    const url = await publish('cdn/covers/' + name, version, async work => {
      const sharp = (await import('sharp')).default
      const image = await readStoredImage(stored)
      const path = join(work, name)
      await sharp(image.body).rotate().resize({ width: 384, height: 576, fit: 'inside', withoutEnlargement: true }).webp({ quality: 76 }).toFile(path)
      return path
    }, true)
    coverLinks.set(cacheKey, { url, until: Date.now() + 120000 })
    if (coverLinks.size > 512) coverLinks.delete(coverLinks.keys().next().value!)
    return url
  } catch (error: any) {
    if (error.statusCode !== 503) throw error
    return storedCdnUrl(stored, true)
  }
}

export function redirectToBaidu(event: H3Event, url: string) {
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'referrer-policy', 'no-referrer')
  return sendRedirect(event, url, 307)
}
