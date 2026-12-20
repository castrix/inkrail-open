import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { downloadSocialArchive, nativeSocialArgs } from '../server/services/archive-social-download'
import { listArchiveImages } from '../server/services/archive-files'

const fixtureMp4 = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex')
const fixturePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHuoAAAAASUVORK5CYII=', 'base64')
const directories: string[] = []
afterEach(async () => {
  for (const dir of directories.splice(0)) {
    if (dir.startsWith(join(tmpdir(), 'inkrail-social-fixture-'))) await rm(dir, { recursive: true, force: true })
  }
})
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'inkrail-social-fixture-'))
  directories.push(directory)
  return {
    url: 'https://x.com/example/status/9876', platform: 'x' as const, jobId: 'fixture1',
    directory, python: process.execPath, ffmpeg: process.execPath, signal: new AbortController().signal,
    beforePublish: (_path: string) => {}
  }
}

describe('Inkrail native social archive', () => {
  it('finalizes one standalone verified MP4 only after marking offline, and reuses it on retry', async () => {
    const options = await fixture()
    let calls = 0
    let marked = ''
    const output = await downloadSocialArchive({
      ...options,
      beforePublish: path => {
        expect(basename(path)).toBe('fixture1.mp4')
        marked = path
      },
      run: async (_python, args, cwd) => {
        calls++
        expect(args.at(-1)).toBe(options.url)
        expect(await stat(join(options.directory, 'fixture1.mp4')).then(() => true, () => false)).toBe(false)
        if (args.includes('yt_dlp')) await writeFile(join(cwd, 'video.mp4'), fixtureMp4)
      }
    })
    expect(calls).toBe(2)
    expect(output.path).toBe(marked)
    expect(await readdir(options.directory)).toEqual(['fixture1.mp4'])
    const retry = await downloadSocialArchive({ ...options, run: async () => { throw new Error('Unexpected process restart') } })
    expect(retry).toEqual(output)
  })

  it('publishes a single verified mixed archive with image and video, and no loose duplicates', async () => {
    const options = await fixture()
    let marked = ''
    const output = await downloadSocialArchive({
      ...options,
      beforePublish: path => { marked = path },
      run: async (_python, args, cwd) => {
        if (args.includes('gallery_dl')) await writeFile(join(cwd, 'image.png'), fixturePng)
        else await writeFile(join(cwd, 'video.mp4'), fixtureMp4)
      }
    })
    expect(output.path).toBe(marked)
    expect(await readdir(options.directory)).toEqual(['fixture1.archive'])
    expect((await listArchiveImages(output.path)).map(entry => entry.name)).toEqual(['001.png', '002.mp4'])
  })

  it('rejects fake media and untrusted hosts and cleans staging', async () => {
    const options = await fixture()
    await expect(downloadSocialArchive({ ...options, run: async (_python, _args, cwd) => {
      await writeFile(join(cwd, 'fake.mp4'), '<html>this is not a movie</html>')
    } })).rejects.toThrow(/invalid media/)
    await expect(downloadSocialArchive({ ...options, url: 'https://x.com.attacker.invalid/post' })).rejects.toThrow(/Unsupported/)
    expect(await readdir(options.directory)).toEqual([])
  })

  it('will not publish canceled work and keeps CLI cookie/config opt-ins absent', async () => {
    const options = await fixture(), controller = new AbortController()
    await expect(downloadSocialArchive({ ...options, signal: controller.signal, run: async () => {
      controller.abort()
    } })).rejects.toThrow()
    expect(await readdir(options.directory)).toEqual([])
    expect(nativeSocialArgs(options.url, options.directory, 'video', options.ffmpeg)).toContain('--ignore-config')
    expect(nativeSocialArgs(options.url, options.directory, 'images', options.ffmpeg)).toContain('--config-ignore')
  })
})
