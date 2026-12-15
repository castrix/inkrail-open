import { rasterContentType } from './raster-format'

export async function imageObjectUrl(stream: ReadableStream<Uint8Array<ArrayBuffer>>, file: { size: number, contentType: string }, signal: AbortSignal) {
  const reader = stream.getReader()
  const parts: BlobPart[] = []
  const header = new Uint8Array(12)
  let total = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    if (total < header.length) header.set(value.subarray(0, header.length - total), total)
    total += value.byteLength
    if (total > file.size) {
      await reader.cancel()
      throw new Error('Cloud image exceeds expected size.')
    }
    parts.push(value)
  }
  signal.throwIfAborted()
  if (total !== file.size) throw new Error('Incomplete Cloud image.')
  return URL.createObjectURL(new Blob(parts, { type: rasterContentType(header, file.contentType) }))
}

export function releaseImage(src?: string) {
  if (src?.startsWith('blob:')) URL.revokeObjectURL(src)
}
