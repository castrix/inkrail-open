import type { BigIntStats } from 'node:fs'
import { open, stat } from 'node:fs/promises'

const stamp = (info: BigIntStats) => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')

// On Windows openAsBlob can report a size modulo 4 GiB. Use positional reads
// for ZIP64 and multipart backups, never a Blob spanning the entire file.
export async function fileRanges(path: string, maxBytes: number) {
  const info = await stat(path, { bigint: true })
  const size = Number(info.size)
  if (!info.isFile() || !Number.isSafeInteger(size)) throw new RangeError('Unsupported file')
  const version = stamp(info)
  return {
    size, version,
    async read(offset: number, length: number) {
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
          offset < 0 || length < 0 || length > maxBytes) throw new RangeError('Invalid file range')
      const file = await open(path, 'r')
      try {
        if (stamp(await file.stat({ bigint: true })) !== version) throw new Error('File changed')
        const bytes = new Uint8Array(Math.max(0, Math.min(length, size - offset)))
        for (let at = 0; at < bytes.length;) {
          const { bytesRead } = await file.read(bytes, at, bytes.length - at, offset + at)
          if (!bytesRead) throw new Error('Incomplete file range')
          at += bytesRead
        }
        return bytes
      } finally { await file.close() }
    }
  }
}

export type FileRanges = Awaited<ReturnType<typeof fileRanges>>
