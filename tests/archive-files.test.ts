import { afterAll, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { archiveCommand, archiveImagePath, listArchiveImages, parseArchiveListing, readStoredImage } from '../server/services/archive-files'
import { canonicalArchiveUrl, socialArchivePlatform, publicAddress } from '../server/services/archive-download'
import { dataRoot } from '../server/services/storage'
import { MAX_ARCHIVE_IMAGE_BYTES } from '../shared/utils/reader-media'

describe('archive input and safety', () => {
  it('normalizes repeated Filester pastes and rejects non-download pages', () => {
    expect(canonicalArchiveUrl(' https://www.filester.me/d/bLhmYNa/?utm=x#top ')).toBe('https://filester.me/d/bLhmYNa')
    expect(canonicalArchiveUrl('https://example.org/video.mp4')).toBe('https://example.org/video.mp4')
    expect(canonicalArchiveUrl('https://example.org/audio.mp3')).toBe('https://example.org/audio.mp3')
    expect(canonicalArchiveUrl('https://www.filester.gg/d/7DUjE7c/?utm=x')).toBe('https://filester.gg/d/7DUjE7c')
    expect(canonicalArchiveUrl('https://filester.si/d/album-4_set/?utm=x')).toBe('https://filester.si/d/album-4_set')
    expect(() => canonicalArchiveUrl('https://filester.me/d/one/other')).toThrow()
    expect(canonicalArchiveUrl('https://www.instagram.com/p/DfUJnWqn15e/?mdxt=tracking#comments')).toBe('https://instagram.com/p/DfUJnWqn15e/')
    expect(canonicalArchiveUrl('https://x.com/example/status/123456789?ref_src=test')).toBe('https://x.com/example/status/123456789')
    expect(socialArchivePlatform(new URL('https://fb.watch/abc123/'))).toBe('facebook')
    expect(() => canonicalArchiveUrl('https://filester.gg/f/user')).toThrow()
    expect(() => canonicalArchiveUrl('https://instagram.com/example')).toThrow()
    expect(() => canonicalArchiveUrl('https://filester.me/f/user')).toThrow()
    expect(() => canonicalArchiveUrl('file:///test.zip')).toThrow()
    expect(() => canonicalArchiveUrl('https://user:pass@example.org/test.zip')).toThrow()
  })
  it('blocks local and tailnet download addresses', () => {
    for (const address of ['127.0.0.1', '10.0.0.1', '172.31.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.9', '::1', '::ffff:127.0.0.1', 'fc00::1']) expect(publicAddress(address)).toBe(false)
    expect(publicAddress('1.1.1.1')).toBe(true)
  })
  it('indexes full-resolution album photos through 96 MiB while keeping a hard per-file bound', () => {
    const photos = [65, 72, 78, 96].map(mib => 'Path = photo-' + mib + '.png\nSize = ' + mib * 1024 ** 2)
    expect(parseArchiveListing(photos.join('\n\n'))).toHaveLength(4)
    expect(() => parseArchiveListing('Path = giant.jpg\nSize = ' + (MAX_ARCHIVE_IMAGE_BYTES + 1))).toThrow(/size/)
  })
  it('rejects encrypted, oversized, empty, and duplicate image archives', () => {
    expect(() => parseArchiveListing('Path = page.png\nSize = 4\nEncrypted = +')).toThrow(/Password/)
    expect(() => parseArchiveListing('Path = page.png\nSize = 999999999')).toThrow(/size/)
    expect(() => parseArchiveListing('Path = readme.txt\nSize = 4')).toThrow(/no supported/)
    expect(() => parseArchiveListing('Path = page.png\nSize = 4\n\nPath = page.png\nSize = 4')).toThrow(/Duplicate/)
  })
  it('rejects archive references outside the data folder', async () => {
    await expect(readStoredImage(archiveImagePath(resolve(dataRoot(), '../outside.zip'), '1.png'))).rejects.toThrow(/Invalid image path/)
  })
})

describe('real archive images', () => {
  let directory = ''
  afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }) })
  it('indexes nested Unicode filenames naturally and reads only the requested image from ZIP and 7z', async () => {
    await mkdir(resolve(dataRoot(), 'archive-tests'), { recursive: true })
    directory = await mkdtemp(resolve(dataRoot(), 'archive-tests', 'test-'))
    const images = resolve(directory, '日本語'); await mkdir(images)
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
    for (const name of ['10.png', '2.png', '1.png', '.hidden.png']) await writeFile(resolve(images, name), png)
    await writeFile(resolve(images, 'readme.txt'), 'ignored')
    for (const format of ['zip', '7z']) {
      const archive = resolve(directory, `book.${format}`)
      await archiveCommand(['a', `-t${format}`, archive, images], 1024 * 1024)
      const entries = await listArchiveImages(archive)
      expect(entries.map(entry => entry.name.replaceAll('\\', '/').split('/').pop())).toEqual(['1.png', '2.png', '10.png'])
      const image = await readStoredImage(archiveImagePath(archive, entries[1]!.name))
      expect(image.contentType).toBe('image/png'); expect(image.body.equals(png)).toBe(true)
    }
  }, 30_000)
})
