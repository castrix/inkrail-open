import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, isAbsolute, relative, resolve } from 'node:path'
import { dataRoot } from './storage'
import { readerMedia } from '../../shared/utils/reader-media'

const require = createRequire(resolve(process.cwd(), 'package.json'))
const MAX_IMAGE = 64 * 1024 * 1024
export const MAX_MEDIA = 5 * 1024 * 1024 * 1024
export const mediaEntry = (name: string) => Boolean(readerMedia(name)) && !name.replaceAll('\\', '/').split('/').some(part => part === '__MACOSX' || part.startsWith('.'))
export const imageEntry = (name: string) => /\.(jpe?g|png|webp|avif|gif)$/i.test(name) && !name.replaceAll('\\', '/').split('/').some(part => part === '__MACOSX' || part.startsWith('.'))
export const naturalOrder = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }) || a.localeCompare(b)

export async function archiveBinary() {
  if (process.env.INKRAIL_7ZIP_PATH) return process.env.INKRAIL_7ZIP_PATH
  if (process.platform === 'win32') {
    const installed = resolve(process.env.ProgramFiles || 'C:/Program Files', '7-Zip/7z.exe')
    if (await access(installed).then(() => true, () => false)) return installed
  }
  return require('7zip-bin').path7za as string
}

export async function archiveCommand(args: string[], limit: number) {
  const executable = await archiveBinary()
  return new Promise<Buffer>((done, fail) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks: Buffer[] = []; let size = 0, error = ''
    const timer = setTimeout(() => { child.kill(); fail(new Error('Archive operation timed out')) }, 120_000)
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) { child.kill(); fail(new Error('Archive entry exceeds the supported size limit')) }
      else chunks.push(chunk)
    })
    child.stderr.on('data', chunk => { if (error.length < 2000) error += chunk.toString() })
    child.once('error', err => { clearTimeout(timer); fail(err) })
    child.once('close', code => { clearTimeout(timer); if (code !== 0) fail(new Error(error.trim() || 'Invalid, encrypted, or unsupported archive')); else done(Buffer.concat(chunks)) })
  })
}

export function parseArchiveListing(listing: string) {
  const entries = listing.replaceAll('\r\n', '\n').split('\n\n').map(block => {
    const fields = Object.fromEntries(block.split('\n').filter(line => line.includes(' = ')).map(line => { const i = line.indexOf(' = '); return [line.slice(0, i), line.slice(i + 3)] }))
    return { name: fields.Path || '', size: Number(fields.Size), encrypted: fields.Encrypted === '+', folder: fields.Folder === '+' || (fields.Attributes || '').startsWith('D') }
  }).filter(entry => !entry.folder && mediaEntry(entry.name))
  if (!entries.length) throw new Error('The archive contains no supported images, video, or audio')
  if (entries.length > 20000) throw new Error('The archive contains too many media files (maximum 20,000)')
  for (const entry of entries) {
    if (entry.encrypted) throw new Error('Password-protected archives are not supported')
    if (!Number.isFinite(entry.size) || entry.size <= 0 || entry.size > (imageEntry(entry.name) ? MAX_IMAGE : MAX_MEDIA)) throw new Error('An archive media file exceeds the supported size limit')
    if (/[\r\n\0]/.test(entry.name)) throw new Error('Invalid archive image name')
  }
  if (new Set(entries.map(entry => entry.name)).size !== entries.length) throw new Error('Duplicate archive media names')
  return entries.sort((a, b) => naturalOrder(a.name, b.name))
}

export async function listArchiveImages(path: string) {
  return parseArchiveListing((await archiveCommand(['l', '-slt', '-ba', '-sccUTF-8', '-p', '--', path], 16 * 1024 * 1024)).toString('utf8'))
}

export function archiveImagePath(path: string, entry: string) { return `archive:${JSON.stringify({ path, entry })}` }

export function storedMediaReference(stored: string) {
  const archived = stored.startsWith('archive:')
  const value = archived ? JSON.parse(stored.slice(8)) as { path: string, entry: string } : { path: stored, entry: '' }
  const path = resolve(value.path), inside = relative(dataRoot(), path)
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error('Invalid image path')
  if (archived && (!mediaEntry(value.entry) || /[\r\n\0]/.test(value.entry))) throw new Error('Invalid archive media')
  return { path, entry: value.entry, archived }
}

export async function readStoredImage(stored: string) {
  const value = storedMediaReference(stored)
  const { path, archived } = value
  if (readerMedia(value.entry || path)?.mediaType === 'video') {
    const { videoThumbnail } = await import('./video-thumbnail')
    return { body: await videoThumbnail(stored), contentType: 'image/jpeg' }
  }
  if (archived && (!imageEntry(value.entry) || /[\r\n\0]/.test(value.entry))) throw new Error('Invalid archive image')
  const extension = extname(archived ? value.entry : path).toLowerCase()
  const contentType = ({ '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif' } as Record<string, string>)[extension] || 'image/jpeg'
  const body = archived ? await archiveCommand(['x', '-so', '-spd', '-p', '--', path, value.entry], MAX_IMAGE) : await (await import('node:fs/promises')).readFile(path)
  return { body, contentType }
}
