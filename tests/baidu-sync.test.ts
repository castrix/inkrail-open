import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { baiduSettings, runBaiduSync } from '../server/services/baidu-sync'
import { BaiduError } from '../server/services/baidu-transport'
import { setArchiveBackupExcluded } from '../server/services/archive-backup-policy'

vi.mock('../server/lib/prisma', () => ({ default: { scrapeJob: { findMany: async () => [
  { payload: JSON.stringify({ torrent: { hash: 'hash' } }) }
] } } }))

let root: string
const day = (n: number, hour = 2) => new Date(2026, 10, n, hour)
const client = () => ({ account: vi.fn(async () => '123'), mkdir: vi.fn(), upload: vi.fn(async (_local: string, _remote: string) => {}) })
async function file(name: string, body = 'abc') {
  const path = join(root, name)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, body)
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'inkrail-baidu-'))
  vi.stubEnv('DATA_DIR', root)
  await baiduSettings(false)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})
it('uploads each download tree only when due and only when content changes', async () => {
  const api = client()
  for (const path of ['library/book/page', 'archives/a.archive', 'torrents/hash/book.zip', 'archives/a.part.etag',
    'archives/media-cache/img', 'archives/job.clipdrop/temp', 'library/book/file.tmp', 'torrents/incomplete/content.zip', 'database/private']) await file(path)
  await runBaiduSync(day(1, 1), api)
  expect(api.account).not.toHaveBeenCalled()
  await Promise.all([runBaiduSync(day(1), api), runBaiduSync(day(1), api)])
  expect(api.upload.mock.calls.map(call => call[1])).toEqual(['/inkrail-open/library/book/page', '/inkrail-open/archives/a.archive', '/inkrail-open/torrents/hash/book.zip'])
  await file('library/book/page', 'xyz')
  await file('archives/a.archive')
  await runBaiduSync(day(1), api)
  expect(api.upload).toHaveBeenCalledTimes(3)
  await runBaiduSync(day(2), api)
  expect(api.upload).toHaveBeenCalledTimes(4)
  expect(api.upload.mock.lastCall?.[1]).toBe('/inkrail-open/library/book/page')
  await runBaiduSync(day(3), api)
  expect(api.upload).toHaveBeenCalledTimes(4)
})
it('leaves offline-only archives out of the Baidu backup and preserves its receipt', async () => {
  const api = client()
  const previous = 'archives/saved.mp4'
  await file(previous)
  await runBaiduSync(day(1), api)
  setArchiveBackupExcluded(previous, true)
  setArchiveBackupExcluded('archives/mixed.archive', true)
  await file('archives/mixed.archive')
  await file('archives/sibling.archive')
  await runBaiduSync(day(2), api)
  setArchiveBackupExcluded(previous, false)
  await runBaiduSync(day(3), api)
  expect(api.upload.mock.calls.map(call => call[1])).toEqual(['/inkrail-open/'+previous,'/inkrail-open/archives/sibling.archive'])
})
it('persists pause, stops between files and retries unconfirmed uploads', async () => {
  const api = client()
  await file('library/a')
  await file('archives/b')
  api.upload.mockImplementationOnce(async () => { await baiduSettings(true) })
  await runBaiduSync(day(1), api)
  expect((await baiduSettings()).paused).toBe(true)
  await runBaiduSync(day(2), api)
  expect(api.upload).toHaveBeenCalledTimes(1)
  await baiduSettings(false)
  api.upload.mockRejectedValueOnce(new Error('Offline'))
  await runBaiduSync(day(2), api)
  expect((await baiduSettings()).message).toContain('1 failed')
  await runBaiduSync(day(3), api)
  expect(api.upload.mock.calls.map(call => call[1])).toEqual(['/inkrail-open/library/a', '/inkrail-open/archives/b', '/inkrail-open/archives/b'])
})
it('resumes a requested initial backup outside the 2 AM window, including a partially successful batch', async () => {
  for (const name of ['a','b','c','d']) await file('library/' + name)
  const api = { ...client(), uploadGroup: vi.fn(async (_paths: string[], _parent: string) => {}) }
  await baiduSettings(true)
  await runBaiduSync(day(1, 11), api, true)
  expect((await baiduSettings()).initialPending).toBe(true)
  await baiduSettings(false)
  api.uploadGroup.mockRejectedValueOnce(Object.assign(new Error('Incomplete'), {completedPaths:['/inkrail-open/library/a']}))
  await runBaiduSync(day(1, 12), api)
  expect(await baiduSettings()).toMatchObject({initialPending:true, totalFiles:4, checkedFiles:1})
  await runBaiduSync(day(1, 13), api, true)
  expect(api.uploadGroup.mock.lastCall?.[0].length).toBe(3)
  expect(await baiduSettings()).toMatchObject({initialPending:false, totalFiles:4, checkedFiles:4})
})

it('refills native slots across folders while the first file stalls, retrying only failures', async () => {
  for (const name of ['library/alpha/a.jpg', 'library/beta/b.jpg', 'archives/probe.zip']) await file(name)
  const api = { ...client(), uploadConcurrency: 2 }
  let release!: () => void
  const stalled = new Promise<void>(resolve => { release = resolve })
  let running = 0, peak = 0
  api.upload.mockImplementation(async (_local, remote) => {
    peak = Math.max(++running, peak)
    try {
      if (remote.endsWith('a.jpg')) await stalled
      if (remote.endsWith('b.jpg')) throw new Error('Network')
      if (remote.endsWith('probe.zip')) release()
    } finally { running-- }
  })
  await runBaiduSync(day(2), api, true)
  expect(peak).toBe(2)
  expect(await baiduSettings()).toMatchObject({ initialPending:true, checkedFiles:2 })
  api.upload.mockClear().mockResolvedValue(undefined)
  await runBaiduSync(day(3), api, true)
  expect(api.upload.mock.calls.map(call => call[1])).toEqual(['/inkrail-open/library/beta/b.jpg'])
  expect(await baiduSettings()).toMatchObject({ initialPending:false, checkedFiles:3 })
})

it('drains started work on pause and stops submitting after a provider limit', async () => {
  for (const name of ['a','b','c','d','e','f']) await file('library/' + name)
  const api = { ...client(), uploadConcurrency: 2 }
  api.upload.mockImplementationOnce(async () => { await baiduSettings(true) })
  await runBaiduSync(day(2), api, true)
  const paused = await baiduSettings()
  expect(paused).toMatchObject({ paused:true, running:false, initialPending:true })
  expect(paused.checkedFiles).toBe(api.upload.mock.calls.length)
  expect(paused.checkedFiles).toBeLessThan(6)
  await baiduSettings(false)
  api.upload.mockClear().mockRejectedValueOnce(new BaiduError('remote:429'))
  await expect(runBaiduSync(day(3), api, true)).rejects.toThrow('429')
  expect(api.upload.mock.calls.length).toBeLessThanOrEqual(2)
  expect(await baiduSettings()).toMatchObject({ running:false, initialPending:true })
  await runBaiduSync(day(4), api, true)
  expect(await baiduSettings()).toMatchObject({ initialPending:false, checkedFiles:6 })
})
