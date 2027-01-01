import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile, utimes, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createR2Client, R2Error, r2KeyPath } from '../server/services/r2-client'
import { multipartDigests, sendParts } from '../server/services/r2-multipart'
import { fileRanges } from '../server/services/file-ranges'
import { r2Mime, r2ObjectKey, runR2Sync } from '../server/services/r2-sync'
import { r2Status, setR2Sync } from '../server/services/r2-state'
import { storedR2Url } from '../server/services/cloud-delivery'
import { baiduSettings } from '../server/services/baidu-sync'
import { setArchiveBackupExcluded } from '../server/services/archive-backup-policy'
import { downloadEntries } from '../server/services/download-inventory'
import { deliverySuffix, r2Delivery } from '../shared/utils/delivery'
import { baiduDelivery } from '../shared/utils/baidu-stream'

vi.mock('../server/lib/prisma', () => ({ default: { scrapeJob: { findMany: async () => [
  { payload: JSON.stringify({ torrent: { hash: 'complete' } }) }
] } } }))

const config = { bucket: 'read-test', key: 'test-id', secret: 'not-a-real-key', endpoint: 'https://' + '0'.repeat(32) + '.r2.cloudflarestorage.com' }
const md5 = (bytes: Uint8Array | string) => createHash('md5').update(bytes).digest('hex')
function api(bucket = config.bucket) {
  return { ...createR2Client({ ...config, bucket }), put: vi.fn(async (_name: string, body: Blob, _type: string, digest: string) => {
    expect(md5(new Uint8Array(await body.arrayBuffer()))).toBe(digest)
  }) }
}
let root: string
async function file(path: string, content: string | Uint8Array = 'abc') {
  const local = join(root, path)
  await mkdir(dirname(local), { recursive: true })
  await writeFile(local, content)
  return local
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'inkrail-r2-'))
  vi.stubEnv('DATA_DIR', root)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
})

it('restricts signed GETs to the configured bucket and preserves the encoded object key', async () => {
  const client = api()
  expect(() => createR2Client({ ...config, endpoint: 'http://untrusted.invalid' })).toThrow()
  expect(() => createR2Client({ ...config, bucket: 'untrusted/../other' })).toThrow()
  for (const bad of ['/a', '../key', 'a/../b', 'a\\b', 'a//b', 'a/./b', 'a\0b', '中'.repeat(400)]) {
    expect(() => r2KeyPath(bad)).toThrow()
  }
  for (const bad of ['settings/a', 'library/.secret', 'database/main', 'library/../key']) {
    expect(() => r2ObjectKey(bad)).toThrow()
  }
  const name = "library/Book ?#/中 + % (cover)'!.webp"
  const url = new URL(await client.sign(r2ObjectKey(name), 300, 'A cover.webp'))
  expect(decodeURIComponent(url.pathname)).toBe('/read-test/inkrail/' + name)
  expect(url.searchParams.get('X-Amz-Expires')).toBe('300')
  expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/)
  expect(url.searchParams.get('response-content-disposition')).toContain('A%20cover.webp')
  expect(url.href).not.toContain(config.secret)
  await expect(client.sign('a', 86401)).rejects.toThrow()
})

it('checks upload digests and converts failures into safe codes', async () => {
  const client = createR2Client(config)
  const blob = new Blob(['abc'])
  const request = vi.fn(async (_request: Request) => new Response('', { status: 200, headers: { etag: '"' + md5('abc') + '"' } }))
  vi.stubGlobal('fetch', request)
  await client.put('inkrail/library/one', blob, 'text/plain', md5('abc'))
  const sent = request.mock.calls[0]![0]
  expect(sent.method).toBe('PUT')
  expect(sent.headers.get('content-md5')).toBe(Buffer.from(md5('abc'), 'hex').toString('base64'))
  expect(sent.headers.get('cache-control')).toContain('private')
  expect(sent.redirect).toBe('error')
  request.mockResolvedValueOnce(new Response('', { status: 200, headers: { etag: '"mismatch"' } }))
  await expect(client.put('inkrail/library/one', blob, 'text/plain', md5('abc'))).rejects.toMatchObject({ code: 'integrity' })
  request.mockResolvedValueOnce(new Response(config.secret, { status: 403 }))
  await expect(client.head('one')).rejects.toMatchObject({ code: 'denied', message: 'R2: denied (HTTP 403)' })
  request.mockRejectedValueOnce(new Error('network ' + config.secret))
  await expect(client.head('one')).rejects.toMatchObject({ code: 'unavailable', message: 'R2: unavailable' })
})

it('syncs downloads only after opt-in, skips temporary and incomplete items and isolates each bucket', async () => {
  const client = api()
  const selected = ['library/book/page.jpg', 'library/book/chapter.md', 'archives/1.archive', 'torrents/complete/book.zip']
  for (const path of [...selected, 'library/book/chapter.md.tmp', 'library/book/p.jpg.removing-19cebcce-8614-4061-ab20-98176b64934f', 'library/.settings', 'library/part.tmp',
    'archives/1.part', 'archives/1.part.etag', 'archives/media-cache/movie.mp4', 'torrents/partial/book.zip',
    'torrents/complete/book.!qB', 'settings/secret', 'database/test.db']) await file(path)
  await symlink(join(root, 'settings'), join(root, 'library', 'link'), 'junction')
  expect(await runR2Sync(client)).toBeUndefined()
  expect(client.put).not.toHaveBeenCalled()
  await setR2Sync({ enabled: true }, client)
  await runR2Sync(client)
  expect(client.put.mock.calls.map(([path]) => path).sort()).toEqual(selected.map(r2ObjectKey).sort())
  expect(await r2Status(client)).toMatchObject({ total: 4, ready: 4, readyBytes: 12, running: false, failed: 0 })
  expect(JSON.stringify(await r2Status(client))).not.toContain(config.endpoint)
  const other = api('other-bucket')
  expect(await r2Status(other)).toMatchObject({ enabled: false, ready: 0 })
  expect(await storedR2Url(join(root, selected[0]!), {}, other)).toBeNull()
  await setR2Sync({ syncNow: true }, client)
  expect(await runR2Sync(client)).toMatchObject({ ready: 4, sent: 0 })
  expect(client.put).toHaveBeenCalledTimes(4)
})

it('keeps excluded videos and packed archives locally visible without uploading them', async () => {
  const client = api()
  const video = 'archives/' + 'c'.repeat(25) + '.mp4'
  const packed = 'archives/' + 'd'.repeat(25) + '.archive'
  const unaffected = 'archives/other.archive'
  for (const name of [video, packed, unaffected]) await file(name)
  setArchiveBackupExcluded(video, true)
  setArchiveBackupExcluded(packed, true)
  await setR2Sync({ enabled: true }, client)
  await runR2Sync(client)
  expect(client.put.mock.calls.map(([key]) => key)).toEqual([r2ObjectKey(unaffected)])
  expect((await downloadEntries(root, 'archives')).map(entry => 'archives/' + entry.name).sort())
    .toEqual([video, packed, unaffected].sort())
  expect(await storedR2Url(join(root, video), {}, client)).toBeNull()
  setArchiveBackupExcluded(video, false)
  await setR2Sync({ syncNow: true }, client)
  await runR2Sync(client)
  expect(client.put.mock.calls.map(([key]) => key)).toEqual([r2ObjectKey(unaffected), r2ObjectKey(video)])
})

it('handles a changed download, a touch, a pause and an upload race without signing stale data', async () => {
  const client = api()
  const name = 'library/novel/title.md'
  const path = await file(name)
  await setR2Sync({ enabled: true }, client)
  await runR2Sync(client)
  const link = await storedR2Url(path, {}, client)
  expect(link).toContain('X-Amz-Signature')
  await utimes(path, 1, 1)
  await setR2Sync({ syncNow: true }, client)
  await runR2Sync(client)
  expect(client.put).toHaveBeenCalledTimes(1)
  await setR2Sync({ enabled: false }, client)
  expect(await storedR2Url(path, {}, client)).toBeTruthy()
  await file(name, 'new')
  expect(await storedR2Url(path, {}, client)).toBeNull()
  expect(await runR2Sync(client)).toBeUndefined()
  await setR2Sync({ enabled: true }, client)
  client.put.mockImplementationOnce(async () => { await file(name, 'changed again') })
  await runR2Sync(client)
  expect(await r2Status(client)).toMatchObject({ failed: 1, ready: 0, error: 'integrity' })
  expect(await storedR2Url(path, {}, client)).toBeNull()
  await setR2Sync({ syncNow: true }, client)
  expect(await runR2Sync(client)).toMatchObject({ ready: 1, failed: 0 })
  expect(await storedR2Url(path, {}, client)).toBeTruthy()
})

it('holds one cross-process lease and finishes an in-flight upload after pause', async () => {
  const client = api()
  for (const name of ['a', 'b', 'c']) await file('library/' + name)
  await setR2Sync({ enabled: true }, client)
  const entered = Promise.withResolvers<void>()
  const done = Promise.withResolvers<void>()
  client.put.mockImplementationOnce(async () => { entered.resolve(); await done.promise })
  const first = runR2Sync(client, 1)
  await entered.promise
  expect(await runR2Sync(client, 1)).toBeUndefined()
  await setR2Sync({ enabled: false }, client)
  done.resolve()
  await first
  expect(await r2Status(client)).toMatchObject({ ready: 1, total: 3, enabled: false, running: false })
  await setR2Sync({ enabled: true }, client)
  await runR2Sync(client, 1)
  expect(client.put).toHaveBeenCalledTimes(3)
  expect(await r2Status(client)).toMatchObject({ ready: 3, failed: 0 })
})

it('backs up newly finished downloads on the next scheduled scan and leaves old receipts alone', async () => {
  const client = api()
  const now = Date.now()
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    await file('library/a/title.md')
    await setR2Sync({ enabled: true }, client)
    await runR2Sync(client)
    await file('library/a/chapter2.md')
    expect(await runR2Sync(client)).toBeUndefined()
    vi.setSystemTime(now + 11 * 60_000)
    expect(await runR2Sync(client)).toMatchObject({ sent: 1, failed: 0, ready: 2 })
    expect(client.put.mock.calls.map(args => args[0])).toEqual(['inkrail/library/a/title.md', 'inkrail/library/a/chapter2.md'])
  } finally { vi.useRealTimers() }
})

it.each(['blob', 'file'])('checks each %s part, the ordered completion payload and the composite ETag', async source => {
  const data = Buffer.alloc(5 * 1024 ** 2 + 3, 17)
  const body = source === 'blob' ? new Blob([data]) : await fileRanges(await file('archives/book.zip', data), 5 * 1024 ** 2)
  const plan = await multipartDigests(body, 5 * 1024 ** 2)
  expect(plan.parts).toEqual([md5(data.subarray(0, -3)), md5(data.subarray(-3))])
  expect(plan.md5).toBe(md5(Buffer.from(plan.parts.join(''), 'hex')) + '-2')
  const url = 'https://test.invalid/bucket/file'
  const calls: string[] = []
  const request = async (path: string, init: RequestInit) => {
    calls.push(init.method + ' ' + path.slice(url.length))
    if (path.endsWith('?uploads=')) return new Response('<UploadId>my+upload=</UploadId>')
    expect(path).toContain('uploadId=my%2Bupload%3D')
    if (init.method === 'PUT') {
      const checksum = md5(new Uint8Array(await (init.body as Blob).arrayBuffer()))
      expect(new Headers(init.headers).get('content-md5')).toBe(Buffer.from(checksum, 'hex').toString('base64'))
      return new Response('', { headers: { ETag: '"' + checksum + '"' } })
    }
    expect(String(init.body)).toContain('<PartNumber>1</PartNumber><ETag>"' + plan.parts[0] + '"</ETag>')
    expect(String(init.body)).toContain('<PartNumber>2</PartNumber><ETag>"' + plan.parts[1] + '"</ETag>')
    return new Response('<CompleteMultipartUploadResult><ETag>&quot;' + plan.md5 + '&quot;</ETag></CompleteMultipartUploadResult>')
  }
  expect(await sendParts(request, url, body, 'application/zip', plan)).toBe(true)
  expect(calls).toHaveLength(4)
  expect(calls[1]).toMatch(/partNumber=1$/)
  expect(calls[2]).toMatch(/partNumber=2$/)
})

it('bounds each file read and refuses to merge revisions across parts', async () => {
  const path = await file('archives/book.zip', 'abcdef')
  const body = await fileRanges(path, 4)
  expect(Buffer.from(await body.read(4, 4)).toString()).toBe('ef')
  await expect(body.read(-1, 1)).rejects.toThrow(RangeError)
  await expect(body.read(0, 5)).rejects.toThrow(RangeError)
  await writeFile(path, 'different')
  await expect(body.read(0, 4)).rejects.toThrow('File changed')
})

it('aborts only the pending upload when a part or the completion checksum fails', async () => {
  const bytes = new Blob(['abc'])
  const plan = await multipartDigests(bytes)
  for (const validPart of [false, true]) {
    const aborts: string[] = []
    const send = async (url: string, init: RequestInit) => {
      if (url.endsWith('uploads=')) return new Response('<UploadId>unfinished</UploadId>')
      if (init.method === 'PUT') return new Response('', { headers: { ETag: validPart ? md5('abc') : 'bad' } })
      if (init.method === 'DELETE') aborts.push(url)
      return new Response('<Error><Code>InvalidPart</Code></Error>')
    }
    expect(await sendParts(send, 'https://test.invalid/one', bytes, 'text/plain', plan)).toBe(false)
    expect(aborts).toEqual(['https://test.invalid/one?uploadId=unfinished'])
  }
})

it('stops on a rejected token, defers automatic retries and accepts a manual retry', async () => {
  const client = api()
  await file('library/book/1.jpg')
  await file('library/book/2.jpg')
  client.put.mockRejectedValueOnce(new R2Error('denied', 403))
  await setR2Sync({ enabled: true }, client)
  await runR2Sync(client, 1)
  expect(await r2Status(client)).toMatchObject({ failed: 1, running: false, error: 'denied' })
  await runR2Sync(client)
  expect(client.put).toHaveBeenCalledTimes(1)
  await setR2Sync({ syncNow: true }, client)
  expect(await runR2Sync(client)).toMatchObject({ ready: 2, failed: 0 })
})

it('preserves the previous Baidu switch and keeps both backups independent of the provider', async () => {
  await mkdir(join(root, 'settings'))
  const legacy = new DatabaseSync(join(root, 'settings', 'baidu-sync.sqlite'))
  legacy.exec('CREATE TABLE delivery(id INTEGER PRIMARY KEY, enabled INTEGER); INSERT INTO delivery VALUES(1,1); PRAGMA user_version=1;')
  legacy.close()
  const client = api()
  expect(await baiduSettings()).toMatchObject({ provider: 'baidu', cdn: true })
  await setR2Sync({ enabled: true }, client)
  await baiduSettings(true, false, 'r2')
  expect(await baiduSettings()).toMatchObject({ provider: 'r2', cdn: false, paused: true })
  expect((await r2Status(client)).enabled).toBe(true)
  await baiduSettings(undefined, true)
  await setR2Sync({ enabled: false }, client)
  expect(await baiduSettings()).toMatchObject({ provider: 'r2', cdn: true, paused: true })
})

it('distinguishes R2 and Baidu archive requests and identifies actual image data', () => {
  for (const zip of [true, false]) {
    const url = '/api/manga/pages/p2/image?v=1'
    expect(r2Delivery(url + deliverySuffix('r2', zip))).toBe(true)
    expect(baiduDelivery(url + deliverySuffix('r2', zip))).toBe(false)
    expect(baiduDelivery(url + deliverySuffix('baidu', zip))).toBe(true)
  }
  expect(r2Delivery('https://unrelated.invalid/image?delivery=r2')).toBe(false)
  expect(r2Mime('a.jpg', Buffer.from('RIFF1234WEBP'))).toBe('image/webp')
  expect(r2Mime('a.archive', Buffer.from('PK'))).toBe('application/zip')
})
