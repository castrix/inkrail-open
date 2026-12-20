import { createHash } from 'node:crypto'
import { extname, resolve } from 'node:path'
import { dataRoot } from './storage'

type FileVersion = { size: number; mtimeMs: number }

// Readers and local deletion must agree on the exact generation of each cache.
export function extractedMediaPath(stored: string, archive: FileVersion, entry: string) {
  const key = createHash('sha256').update(`${stored}:${archive.size}:${archive.mtimeMs}`).digest('hex')
  return resolve(dataRoot(), 'archives', 'media-cache', key + extname(entry).toLowerCase())
}

export function thumbnailPath(stored: string, file: FileVersion) {
  const key = createHash('sha256').update(`v1:${stored}:${file.size}:${file.mtimeMs}`).digest('hex')
  return resolve(dataRoot(), 'archives', 'thumbnail-cache', key + '.jpg')
}
