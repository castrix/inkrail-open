import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { archiveImagePath } from '../server/services/archive-files'
import { cloudArchiveImage, cloudMember } from '../server/services/cloud-archive'

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }))
vi.mock('../server/lib/prisma', () => ({ default: { mangaPage: { findUnique } } }))
vi.mock('../server/services/baidu-cdn', () => ({ storedCdnLinks: vi.fn() }))
vi.mock('../server/services/baidu-sync', () => ({
  baiduSettings: async () => ({ cdn: true, provider: 'r2' })
}))
vi.mock('../server/services/cloud-delivery', () => ({ storedR2Url: async () => 'https://cdn.example/archive' }))

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'inkrail-zip-'))
  vi.stubEnv('DATA_DIR', root)
  await mkdir(join(root, 'archives'))
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
})

async function fixture(first: string) {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0 })
  await zip.add(first, undefined, { directory: first === '/' })
  const name = 'vol/01.jpg'
  await zip.add(name, new TextReader('image bytes'))
  const bytes = await zip.close()
  const file = join(root, 'archives', 'book.archive')
  await writeFile(file, bytes)
  findUnique.mockResolvedValue({ imagePath: archiveImagePath(file, name), downloadStatus: 'COMPLETED' })
  return bytes
}

it('serves the exact byte range of an image after a ZIP root directory marker', async () => {
  const bytes = await fixture('/')
  const member = await cloudMember('page')
  expect(member).toMatchObject({ provider: 'r2', contentType: 'image/jpeg', method: 0, compressedSize: 11 })
  expect(Buffer.from(bytes.subarray(member!.start, member!.start + member!.compressedSize)).toString()).toBe('image bytes')
})

it('locates the central directory and reads a local ZIP64 member past 4 GiB', async ctx => {
  const offset = 2 ** 32 + 4096
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0, offset, zip64: true })
  await zip.add('last.jpg', new TextReader('image bytes'))
  const tail = await zip.close()
  const file = join(root, 'archives', 'large.archive')
  await writeFile(file, '', { flag: 'wx' })
  // Only the ZIP tail occupies disk space. Never zero-fill the 4 GiB gap.
  if (process.platform === 'win32' && spawnSync('fsutil.exe', ['sparse', 'setflag', file], { windowsHide: true }).status !== 0) {
    return ctx.skip('Sparse files unavailable')
  }
  const handle = await open(file, 'r+')
  try { await handle.write(tail, 0, tail.length, offset) } finally { await handle.close() }
  const imagePath = archiveImagePath(file, 'last.jpg')
  findUnique.mockResolvedValue({ imagePath, downloadStatus: 'COMPLETED' })
  expect((await cloudMember('page'))?.start).toBeGreaterThan(offset)
  expect((await cloudArchiveImage(imagePath))?.body.toString()).toBe('image bytes')
})

it.each(['/file.jpg', '../file.jpg', 'C:/file.jpg'])('still rejects the real ZIP path %s', async first => {
  await fixture(first)
  expect(await cloudMember('page')).toBeNull()
})
