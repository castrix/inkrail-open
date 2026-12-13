import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { baiduSettings } from '../server/services/baidu-sync'
import { libraryCoverCdnUrl, baiduSpeedTestFile, sourceCdnUrl, storedCdnUrl } from '../server/services/baidu-cdn'

const cli = vi.hoisted(() => ({ account: vi.fn(async () => '123'), upload: vi.fn(async () => {}), directLink: vi.fn(async (key: string) => 'https://nd7.baidupcs.com' + key) }))
vi.mock('../server/services/baidu-client', () => ({ baiduClient: () => cli }))
let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'inkrail-cdn-test-'))
  vi.stubEnv('DATA_DIR', root)
  await mkdir(join(root, 'library'))
  vi.clearAllMocks()
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})
it('defaults off and changes delivery independently of the backup pause', async () => {
  expect(await baiduSettings()).toMatchObject({ cdn: false, paused: false })
  await baiduSettings(true)
  await baiduSettings(undefined, true)
  expect(await baiduSettings()).toMatchObject({ cdn: true, paused: true })
  expect((await baiduSettings(false)).cdn).toBe(true)
})
it('coalesces publication, skips unchanged content and serves a backed-up file while paused or removed locally', async () => {
  await baiduSettings(false, true)
  const path = join(root, 'library', 'book.txt')
  await writeFile(path, 'first')
  const links = await Promise.all([storedCdnUrl(path), storedCdnUrl(path)])
  expect(links[1]).toEqual(links[0])
  expect(cli.upload).toHaveBeenCalledTimes(1)
  await writeFile(path, 'first')
  await storedCdnUrl(path)
  expect(cli.upload).toHaveBeenCalledTimes(1)
  await writeFile(path, 'other')
  await baiduSettings(true)
  await expect(storedCdnUrl(path)).rejects.toThrow('awaits Baidu sync')
  await baiduSettings(false)
  await storedCdnUrl(path)
  expect(cli.upload).toHaveBeenCalledTimes(2)
  await baiduSettings(true)
  await rm(path)
  expect(await storedCdnUrl(path)).toBe(links[0])
})
it('reuses published source media and refuses to publish settings files', async () => {
  await baiduSettings(false, true)
  const load = vi.fn(async () => Buffer.from('art'))
  const url = 'https://example.org/cover.jpg'
  await sourceCdnUrl('cover', url, load)
  await sourceCdnUrl('cover', url, load)
  expect(load).toHaveBeenCalledTimes(1)
  await expect(storedCdnUrl(join(root, 'settings', 'baidu-sync.sqlite'))).rejects.toThrow('Outside download storage')
})

it('offers a reusable direct speed test independently of the delivery toggle', async () => {
  const { bytes, url } = await baiduSpeedTestFile()
  expect(bytes).toBe(16 * 1024 * 1024)
  expect(url).toMatch(/baidupcs\.com\/inkrail-open\/speedtest\//)
  await baiduSettings(true)
  expect((await baiduSpeedTestFile()).url).toBe(url)
  expect(cli.upload).not.toHaveBeenCalled()
})

it('publishes a compact grid cover and reuses its signed link on repeat views', async () => {
  const sharp = (await import('sharp')).default
  await baiduSettings(false, true)
  const original = join(root, 'library', 'large.png')
  await sharp({create:{width:1200,height:2000,channels:3,background:'#853'}}).png().toFile(original)
  const dimensions: number[] = []
  cli.upload.mockImplementationOnce(async (...args: unknown[]) => {
    const meta = await sharp(await readFile(String(args[0]))).metadata()
    expect(meta.format).toBe('webp')
    dimensions.push(meta.width!,meta.height!)
  })
  expect(await libraryCoverCdnUrl(original)).toMatch(/\/cdn\/covers\/.+\.webp$/)
  await libraryCoverCdnUrl(original)
  expect(Math.max(...dimensions)).toBe(576)
  expect(cli.upload).toHaveBeenCalledTimes(1)
  expect(cli.directLink).toHaveBeenCalledTimes(1)
})
