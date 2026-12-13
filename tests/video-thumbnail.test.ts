import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import ffmpeg from 'ffmpeg-static'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { videoThumbnail } from '../server/services/video-thumbnail'
import { archiveBinary, archiveImagePath, readStoredImage } from '../server/services/archive-files'

it('generates and caches previews for short standalone and archived videos', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'inkrail-thumbnail-'))
  const previous = process.env.DATA_DIR
  process.env.DATA_DIR = root
  try {
    const source = resolve(root, 'clip.mp4')
    await promisify(execFile)(ffmpeg!, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=0.2', '-pix_fmt', 'yuv420p', source], { windowsHide: true })
    const [first, concurrent] = await Promise.all([videoThumbnail(source), videoThumbnail(source)])
    expect(concurrent.equals(first)).toBe(true)
    expect((await sharp(first).metadata()).width).toBe(640)
    expect((await readStoredImage(source)).contentType).toBe('image/jpeg')
    expect((await videoThumbnail(source)).equals(first)).toBe(true)
    expect(await readdir(resolve(root, 'archives', 'thumbnail-cache'))).toHaveLength(1)
    const archive = resolve(root, 'clips.zip')
    await promisify(execFile)(await archiveBinary(), ['a', '-tzip', archive, source], { windowsHide: true })
    const image = await readStoredImage(archiveImagePath(archive, 'clip.mp4'))
    expect(image.contentType).toBe('image/jpeg')
    expect((await sharp(image.body).metadata()).height).toBe(360)
  } finally {
    if (previous === undefined) delete process.env.DATA_DIR
    else process.env.DATA_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)
