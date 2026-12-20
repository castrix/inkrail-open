import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, open, readdir, rename, rm, stat } from 'node:fs/promises'
import { extname, isAbsolute, resolve, sep } from 'node:path'
import { createRequire } from 'node:module'
import { readerMedia } from '../../shared/utils/reader-media'
import { rasterFormat } from '../../shared/utils/raster-format'
import { archiveCommand, listArchiveImages, MAX_MEDIA } from './archive-files'

export type SocialArchivePlatform = 'x' | 'instagram' | 'facebook'
const maxBytes = 10 * 1024 ** 3
const maxImage = 64 * 1024 ** 2
const maxFiles = 200
type Run = (executable: string, args: string[], cwd: string, signal: AbortSignal) => Promise<void>
const require = createRequire(resolve(process.cwd(), 'package.json'))

function stop(child: ReturnType<typeof spawn>) {
  if (!child.pid) return
  if (process.platform === 'win32') {
    const killer = spawn(resolve(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
    killer.once('error', () => child.kill())
    killer.once('close', () => child.kill())
  } else {
    try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill() }
  }
}

const subprocess: Run = (executable, args, cwd, signal) => new Promise((done, fail) => {
  signal.throwIfAborted()
  // No input, shell, inherited browser config, or raw extractor output in job errors.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|systemroot|windir|temp|tmp|tmpdir|lang|lc_all)$/i.test(key)))
  const child = spawn(executable, args, { cwd, env, stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' })
  const cancel = () => stop(child)
  signal.addEventListener('abort', cancel, { once: true })
  child.once('error', () => { signal.removeEventListener('abort', cancel); fail(new Error('Could not start the social media downloader')) })
  child.once('close', code => {
    signal.removeEventListener('abort', cancel)
    if (signal.aborted) fail(signal.reason)
    else if (code === 0) done()
    else fail(new Error('The source did not return downloadable media'))
  })
})

export function nativeSocialArgs(url: string, directory: string, kind: 'images' | 'video', ffmpeg: string, cookieFile?: string) {
  const session = cookieFile ? ['--cookies',cookieFile] : []
  if (kind === 'images') return [
    '-I', '-m', 'gallery_dl', '--config-ignore', '--no-input', '-o', 'cache.file=:memory:', '-o', 'extractor.parent-directory=false',
    '-o', 'extractor.forward-cookies=false', '-o', 'extractor.twitter.videos=false',
    '--range', '1-' + maxFiles, '--child-filter', 'False',
    '--filter', "extension in ('jpg','jpeg','png','webp','gif','avif')", '-D', directory, ...session, '--', url
  ]
  return [
    '-I', '-m', 'yt_dlp', '--ignore-config', '--no-plugin-dirs', '--no-remote-components', '--no-cache-dir',
    '--use-extractors', 'Twitter.*,Instagram.*,Facebook.*', '--no-playlist', '--playlist-items', '1-50',
    '--socket-timeout', '30', '--max-filesize', String(MAX_MEDIA),
    '--format', 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b',
    '--merge-output-format', 'mp4/webm', '--ffmpeg-location', ffmpeg,
    '-o', resolve(directory, '%(playlist_index)03d-%(id).60B.%(ext)s'), ...session, '--', url
  ]
}

async function stagedFiles(directory: string, quotaOnly = false) {
  const entries = await readdir(directory, { withFileTypes: true })
  if (entries.length > maxFiles || entries.some(entry => !entry.isFile())) throw new Error('Invalid or oversized social media staging directory')
  let bytes = 0
  const accepted: { path: string, ext: string }[] = []
  for (const entry of entries.sort((a,b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
    const path = resolve(directory, entry.name), info = await stat(path), type = readerMedia(entry.name)?.mediaType
    bytes += info.size
    if (bytes > maxBytes || info.size > MAX_MEDIA || (type === 'image' && info.size > maxImage)) throw new Error('Social download exceeded its size limit')
    if (quotaOnly || !(type === 'image' || type === 'video') || info.size < 12) continue
    const fd = await open(path, 'r'), head = Buffer.alloc(32)
    try { await fd.read(head, 0, head.length, 0) } finally { await fd.close() }
    const extension = extname(entry.name).toLowerCase()
    let magic = false
    if (type === 'image') {
      const id = rasterFormat(head)
      magic = !!id && (extension === '.' + id || (id === 'jpg' && extension === '.jpeg'))
    } else if (['.mp4','.m4v','.mov'].includes(extension)) {
      magic = head.toString('ascii', 4, 8) === 'ftyp'
    } else if (extension === '.webm') {
      magic = head.readUInt32BE(0) === 0x1a45dfa3
    } else if (extension === '.ogv') {
      magic = head.toString('ascii', 0, 4) === 'OggS'
    }
    if (!magic) throw new Error('Social downloader returned invalid media')
    accepted.push({ path, ext: extension })
  }
  return { bytes, accepted }
}

export async function downloadSocialArchive(options: {
  url: string, platform: SocialArchivePlatform, jobId: string, directory: string, signal: AbortSignal,
  beforePublish: (path: string) => void, run?: Run, python?: string, ffmpeg?: string, cookieFile?: string
}) {
  const { url, platform, jobId, directory, signal, beforePublish, run = subprocess } = options
  if (!/^[a-z\d]{1,64}$/i.test(jobId)) throw new Error('Invalid social archive job')
  const source = new URL(url), host = source.hostname.toLowerCase().replace(/^(www|m)\./, '')
  if (source.protocol !== 'https:' || source.username || source.password || source.port ||
      !(platform === 'x' ? ['x.com','twitter.com'].includes(host) : platform === 'instagram' ? host === 'instagram.com' : ['facebook.com','fb.watch'].includes(host))) {
    throw new Error('Unsupported social archive source')
  }
  const sourceId = source.pathname.split('/').filter(Boolean).at(-1)?.replace(/[^a-z\d_-]/gi, '').slice(0, 64) || 'post'
  const title = platform + '-' + sourceId, root = resolve(directory)
  // A canceled or interrupted job can have published bytes before DB indexing.
  // Reuse its exact one physical item rather than creating a second copy.
  const finals = (await readdir(root, { withFileTypes: true })).filter(entry =>
    entry.isFile() && entry.name.slice(0, -extname(entry.name).length) === jobId &&
    (extname(entry.name) === '.archive' || readerMedia(entry.name)))
  if (finals.length > 1) throw new Error('Social archive job already has multiple local files')
  if (finals.length) {
    signal.throwIfAborted()
    const path = resolve(root, finals[0].name), suffix = extname(path)
    beforePublish(path)
    return { path, name: title + (suffix === '.archive' ? '.zip' : suffix) }
  }
  const python = options.python || process.env.INKRAIL_SOCIAL_PYTHON
  const ffmpeg = options.ffmpeg || process.env.INKRAIL_FFMPEG_PATH || require('ffmpeg-static') as string | null
  if (!python || !isAbsolute(python) || !await stat(python).then(info => info.isFile(), () => false)) throw new Error('Native social downloads are not configured: set INKRAIL_SOCIAL_PYTHON to an Inkrail Python environment with gallery-dl and yt-dlp installed')
  if (!ffmpeg || !isAbsolute(ffmpeg) || !await stat(ffmpeg).then(info => info.isFile(), () => false)) throw new Error('Native social downloads require FFmpeg')
  const stage = await mkdtemp(resolve(root, '.social-'))
  try {
    const found: { path: string, ext: string }[] = []
    let total = 0
    for (const kind of ['images', 'video'] as const) {
      signal.throwIfAborted()
      const cwd = resolve(stage, kind)
      await mkdir(cwd)
      const quota = new AbortController()
      const active = AbortSignal.any([signal, quota.signal, AbortSignal.timeout(8 * 60_000)])
      let watching = false
      const ticker = setInterval(() => {
        if (watching) return
        watching = true
        void stagedFiles(cwd, true).then(current => {
          if (total + current.bytes > maxBytes) quota.abort(new Error('Social download exceeded its size limit'))
        }).catch(error => {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') quota.abort(error)
        }).finally(() => { watching = false })
      }, 1000)
      let succeeded = false
      try { await run(python, nativeSocialArgs(url, cwd, kind, ffmpeg, options.cookieFile), cwd, active); succeeded = true }
      catch { active.throwIfAborted() }
      finally { clearInterval(ticker) }
      active.throwIfAborted()
      const staged = await stagedFiles(cwd)
      total += staged.bytes
      if (total > maxBytes) throw new Error('Social download exceeded its size limit')
      if (succeeded) found.push(...staged.accepted)
    }
    if (!found.length) throw new Error('No supported public media was available. Private posts, links requiring sign-in, and unsupported post types are not downloaded.')
    const single = found.length === 1 ? found[0] : undefined
    const destination = resolve(root, jobId + (single?.ext || '.archive'))
    let completed = single?.path
    if (!completed) {
      const bundle = resolve(stage, 'bundle')
      await mkdir(bundle)
      for (const [index, file] of found.entries()) await rename(file.path, resolve(bundle, String(index + 1).padStart(3, '0') + file.ext))
      completed = resolve(stage, 'result.zip')
      await archiveCommand(['a', '-tzip', '-mx=0', completed, resolve(bundle, '*')], 16 * 1024 * 1024)
      if ((await listArchiveImages(completed)).length !== found.length) throw new Error('Could not verify all bundled social media')
    }
    signal.throwIfAborted()
    beforePublish(destination)
    await rename(completed, destination)
    return { path: destination, name: title + (single?.ext || '.zip') }
  } finally {
    if (stage.startsWith(root + sep) && stage.slice(root.length + 1).startsWith('.social-')) await rm(stage, { recursive: true, force: true })
  }
}
