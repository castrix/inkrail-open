import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { archiveImagePath } from '../server/services/archive-files'
import { cloudMember } from '../server/services/cloud-archive'

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }))
vi.mock('../server/lib/prisma', () => ({ default: { mangaPage: { findUnique } } }))
vi.mock('../server/services/baidu-cdn', () => ({ storedCdnLinks: vi.fn() }))
vi.mock('../server/services/baidu-sync', () => ({
  baiduSettings: async () => ({ cdn: true, provider: 'r2' }),
  fingerprint: async () => 'test'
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

it.each(['/file.jpg', '../file.jpg', 'C:/file.jpg'])('still rejects the real ZIP path %s', async first => {
  await fixture(first)
  expect(await cloudMember('page')).toBeNull()
})
