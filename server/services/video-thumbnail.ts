import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { playableMediaPath } from './reader-media'
import { dataRoot } from './storage'

const preparing = new Map<string, Promise<Buffer>>()
const require = createRequire(resolve(process.cwd(), 'package.json'))

function capture(executable: string, source: string, target: string, seek: string) {
  return new Promise<void>((done, fail) => {
    const child = spawn(executable, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-ss', seek, '-i', source, '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=640:640:force_original_aspect_ratio=decrease', '-threads', '1', '-q:v', '3', target], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let error = ''
    const timer = setTimeout(() => { child.kill(); fail(new Error('Video thumbnail timed out')) }, 60_000)
    child.stderr.on('data', chunk => { if (error.length < 2000) error += chunk.toString() })
    child.once('error', err => { clearTimeout(timer); fail(err) })
    child.once('close', code => { clearTimeout(timer); code === 0 ? done() : fail(new Error(error.trim() || 'Could not generate video thumbnail')) })
  })
}

export async function videoThumbnail(stored: string): Promise<Buffer> {
  const source = await playableMediaPath(stored), file = await stat(source)
  const identity = createHash('sha256').update(`v1:${stored}:${file.size}:${file.mtimeMs}`).digest('hex')
  const target = resolve(dataRoot(), 'archives', 'thumbnail-cache', `${identity}.jpg`)
  const cached = await readFile(target).catch(() => undefined)
  if (cached?.length) return cached
  if (preparing.has(target)) return preparing.get(target)!
  const task = (async () => {
    await mkdir(dirname(target), { recursive: true })
    const temporary = `${target}.${randomUUID()}.jpg`
    const executable = process.env.INKRAIL_FFMPEG_PATH || require('ffmpeg-static') as string | null
    if (!executable) throw new Error('FFmpeg is unavailable on this platform')
    try {
      // Very short clips may have no frame at one second; retry from the start.
      try { await capture(executable, source, temporary, '1'); if (!(await stat(temporary)).size) throw new Error('Empty thumbnail') }
      catch { await capture(executable, source, temporary, '0') }
      const body = await readFile(temporary)
      if (!body.length) throw new Error('Video contains no preview frame')
      await rename(temporary, target)
      return body
    } finally { await rm(temporary, { force: true }).catch(() => undefined) }
  })()
  preparing.set(target, task)
  try { return await task } finally { preparing.delete(target) }
}
