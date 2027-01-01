// Read-only audit. No object URLs, filenames or credentials are printed.
import { createHash } from 'node:crypto'
import { createReadStream, openAsBlob } from 'node:fs'
import { multipartDigests } from '../server/services/r2-multipart'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { load } from 'cheerio'
import { r2Client, R2Error } from '../server/services/r2-client'
import { r2Database, r2Issue } from '../server/services/r2-state'
import { R2_PREFIX } from '../server/services/r2-sync'
import { downloadFiles, downloadFolders, stillMatches } from '../server/services/download-inventory'
import { dataRoot } from '../server/services/storage'
import { checkR2Origin } from './r2-origin'

async function digest(path: string, etag: string) {
  if (etag.includes('-')) return (await multipartDigests(await openAsBlob(path))).md5
  const hash = createHash('md5')
  for await (const part of createReadStream(path)) hash.update(part)
  return hash.digest('hex')
}

async function verify(full: boolean) {
  const client = await r2Client()
  const remote = new Map<string, { bytes: number, md5: string }>()
  let token: string | undefined
  do {
    let xml = ''
    for (let attempt = 0; ; attempt++) {
      try { xml = await client.list(R2_PREFIX, token); break }
      catch (cause) {
        if (attempt >= 3 || !(cause instanceof R2Error) || !['rate', 'unavailable'].includes(cause.code)) throw cause
        await delay(1200 * 2 ** attempt)
      }
    }
    const $ = load(xml, { xml: true })
    if (!$('ListBucketResult').length || $('EncodingType').text() !== 'url') throw new R2Error('invalid')
    for (const item of $('Contents').toArray()) {
      const key = decodeURIComponent($(item).find('Key').text())
      if (!key.startsWith(R2_PREFIX)) throw new R2Error('invalid')
      const path = key.slice(R2_PREFIX.length)
      if (!downloadFolders.some(folder => path.startsWith(folder + '/'))) continue
      if (remote.has(path)) throw new R2Error('invalid')
      remote.set(path, {
        bytes: Number($(item).find('Size').text()),
        md5: $(item).find('ETag').text().replaceAll('"', '')
      })
    }
    const next = $('NextContinuationToken').text()
    if ($('IsTruncated').text() === 'true' && (!next || token === next)) throw new R2Error('invalid')
    token = next
  } while (token)

  const db = await r2Database()
  const summary = { remote: remote.size, local: 0, verified: 0, verifiedBytes: 0, missing: 0, mismatch: 0, changed: 0, remoteOnly: 0 }
  try {
    const previous = db.prepare('SELECT bytes,stamp,md5 FROM copies WHERE target=? AND path=?')
    const root = dataRoot()
    async function check(path: string) {
      const entry = remote.get(path)
      remote.delete(path)
      summary.local++
      if (!entry) { summary.missing++; return }
      const receipt = previous.get(client.identity, path)
      if (!receipt || receipt.md5 !== entry.md5 || Number(receipt.bytes) !== entry.bytes) { summary.mismatch++; return }
      const local = resolve(root, path)
      if (!await stillMatches(local, String(receipt.stamp))) { summary.changed++; return }
      if (full && await digest(local, entry.md5) !== entry.md5) { summary.mismatch++; return }
      summary.verified++
      summary.verifiedBytes += entry.bytes
    }
    let batch: Promise<void>[] = []
    for (const folder of downloadFolders) {
      for await (const path of downloadFiles(root, folder)) {
        if (path.split('/').some(part => part.startsWith('.'))) continue
        batch.push(check(path))
        if (batch.length === (full ? 4 : 24)) {
          await Promise.all(batch)
          batch = []
        }
      }
    }
    await Promise.all(batch)
    summary.remoteOnly = remote.size
    console.log(JSON.stringify({ full, ...summary }))
    if (summary.verified !== summary.local) process.exitCode = 1
  } finally { db.close() }
}

async function main() {
  const { values } = parseArgs({ options: { full: { type: 'boolean' }, origin: { type: 'string' } } })
  if (values.origin === undefined) return verify(Boolean(values.full))
  const result = await checkR2Origin(await r2Client(), values.origin)
  console.log(JSON.stringify(result))
  if (!result.ok) process.exitCode = 1
  else if (values.full) await verify(true)
}

main().catch(error => {
  if (error?.code?.startsWith('ERR_PARSE_ARGS_')) console.error('Usage: npm run r2:verify -- [--origin <Inkrail URL>] [--full]')
  else console.error('Could not complete R2 audit', r2Issue(error))
  process.exitCode = 1
})
