import { createHash } from 'node:crypto'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { baiduClient } from './baidu-client'
import { nativeDownload } from './baidu-session-read'
import { BaiduError } from './baidu-transport'
import { r2Client, R2Error } from './r2-client'
import { BackupError, type BackupFile, type CloudProvider, indexName, maxIndexBytes, sha } from './cloud-catalog'

export type CloudObject = { data: Buffer, revision: string }
export type CloudRemote = {
  provider: CloudProvider, target: string, account: string
  index: () => Promise<CloudObject | null>
  hasDownloads: () => Promise<boolean>
  publish: (data: Buffer, previous: CloudObject | null) => Promise<void>
  read: (file: BackupFile, signal: AbortSignal) => Promise<Response>
}

export function issueCode(cause: unknown) {
  if (cause instanceof BackupError) return cause.code
  if (cause instanceof R2Error) {
    if (cause.status === 412) return 'changed'
    if (cause.code === 'denied' || cause.code === 'config') return 'credentials'
    if (cause.code === 'missing') return 'missing'
    return 'unavailable'
  }
  if (cause instanceof BaiduError) {
    if (['login','account','remote:-6','remote:31045','remote:31064'].includes(cause.kind)) return 'credentials'
    if (['remote:31066','remote:-9'].includes(cause.kind)) return 'missing'
    return 'unavailable'
  }
  if ((cause as NodeJS.ErrnoException)?.code === 'ENOSPC') return 'space'
  if (cause instanceof TypeError || (cause instanceof Error && cause.name === 'TimeoutError')) return 'unavailable'
  return 'local'
}

async function fetchObject(url: string, signal: AbortSignal, range = false) {
  const response = await fetch(url, {
    // A compressed text response can carry a weak ETag even for the exact
    // object. Ask for stored bytes so size and multipart checks stay stable.
    headers: range ? { Range: 'bytes=0-', 'accept-encoding': 'identity' } : { 'accept-encoding': 'identity' },
    signal, redirect: 'error',
    credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer'
  })
  if (!response.body || (response.status !== 200 && !(range && response.status === 206))) {
    await response.body?.cancel()
    throw new BackupError(response.status === 404 ? 'missing' : response.status === 403 ? 'credentials' : 'unavailable')
  }
  return response
}

async function indexBytes(response: Response, expected?: number): Promise<CloudObject> {
  let size = 0
  const parts: Uint8Array[] = []
  const reader = response.body!.getReader()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxIndexBytes) throw new BackupError('invalid')
      parts.push(value)
    }
  } finally { await reader.cancel().catch(() => {}) }
  if (!size || (expected !== undefined && size !== expected)) throw new BackupError('integrity')
  const data = Buffer.concat(parts)
  return { data, revision: sha(data) }
}

const md5 = (data: Buffer) => createHash('md5').update(data).digest('hex')
export async function cloudRemote(provider: CloudProvider): Promise<CloudRemote> {
  if (provider === 'r2') {
    const client = await r2Client()
    const name = 'inkrail/' + indexName
    return {
      provider, target: client.identity, account: '',
      async index() {
        let head
        try { head = await client.head(name) }
        catch (cause) {
          if (cause instanceof R2Error && cause.code === 'missing') return null
          throw cause
        }
        if (!head.size || head.size > maxIndexBytes) throw new BackupError('invalid')
        const result = await indexBytes(await fetchObject(await client.sign(name, 120), AbortSignal.timeout(90_000)), head.size)
        if (md5(result.data) !== head.etag) throw new BackupError('integrity')
        return result
      },
      async hasDownloads() {
        for (const folder of ['library','archives','torrents']) {
          const xml = await client.list('inkrail/' + folder + '/')
          const count = xml.match(/<KeyCount>(\d+)<\/KeyCount>/)?.[1]
          if (!count) throw new BackupError('unavailable')
          if (Number(count)) return true
        }
        return false
      },
      async publish(data, previous) {
        await client.put(name, new Blob([new Uint8Array(data)]), 'application/gzip', md5(data),
          previous ? { match: md5(previous.data), noStore: true } : { createOnly: true })
      },
      async read(file, signal) {
        const url = await client.sign('inkrail/' + file.path, 1800)
        const response = await fetchObject(url, signal)
        if (response.headers.get('etag')?.replace(/^W\//, '').replaceAll('"', '') !== file.hash) {
          await response.body?.cancel()
          throw new BackupError('changed')
        }
        return response
      }
    }
  }

  const client = baiduClient()
  const account = await client.account()
  const name = '/inkrail-open/' + indexName
  const download = async (key: string, signal: AbortSignal, size?: number) => {
    const urls = await client.directLinks(key)
    for (const url of urls.slice(0, 3)) {
      signal.throwIfAborted()
      try { return await fetchObject(url, signal, true) } catch (error) {
        signal.throwIfAborted()
        if (error instanceof BackupError && error.code === 'credentials') {
          const total = size ?? (await client.range(key,0,1)).size
          if (size === undefined && total > maxIndexBytes) throw new BackupError('invalid')
          return nativeDownload(client, key, total, signal)
        }
      }
    }
    throw new BackupError('unavailable')
  }
  async function index() {
    try { return await indexBytes(await download(name, AbortSignal.timeout(120_000))) }
    catch (cause) {
      if (cause instanceof BaiduError && ['remote:31066', 'remote:-9'].includes(cause.kind)) return null
      throw cause
    }
  }
  return {
    provider, target: sha('baidu:' + account), account, index, hasDownloads: client.hasDownloads,
    async publish(data, previous) {
      // Recheck the account and current revision before replacing a Netdisk index.
      if ((await index())?.revision !== previous?.revision) throw new BackupError('changed')
      const dir = await mkdtemp(join(tmpdir(), 'inkrail-backup-'))
      try {
        const path = join(dir, basename(name))
        await writeFile(path, data, { mode: 0o600 })
        await client.upload(path, name)
      } finally { await rm(dir, { recursive: true, force: true }) }
    },
    read: (file, signal) => download('/inkrail-open/' + file.path, signal, file.bytes)
  }
}
