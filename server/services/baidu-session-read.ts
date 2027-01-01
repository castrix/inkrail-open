import { Reader } from '@zip.js/zip.js'
import { baiduClient } from './baidu-client'
import { BaiduError } from './baidu-transport'
import { sha } from './cloud-catalog'
import { MAX_ARCHIVE_IMAGE_BYTES } from '../../shared/utils/reader-media'

// Some Netdisk objects require the account session even for an issued link.
// Keep that session in the native helper. The browser never receives it.
const chunkSize = 1024 * 1024
type Client = ReturnType<typeof baiduClient>
export class NetdiskReader extends Reader<string> {
  direct = false
  constructor(private readonly client: Client, private readonly remote: string, bytes: number) {
    super(remote)
    this.size = bytes
  }

  override async readUint8Array(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || length > MAX_ARCHIVE_IMAGE_BYTES) throw new BaiduError('invalid')
    const body = new Uint8Array(Math.max(0, Math.min(this.size - offset, length)))
    let next = 0
    const pull = async () => {
      while (next < body.length) {
        const at = next
        const count = Math.min(chunkSize,body.length - at)
        next += count
        const part = await this.client.range(this.remote,offset + at,count)
        if (part.size !== this.size) throw new BaiduError('changed')
        body.set(part.data,at)
      }
    }
    await Promise.all([pull(),pull(),pull()])
    return body
  }
}

export async function openNetdisk(remote: string, target: string) {
  const client = baiduClient()
  if (sha('baidu:' + await client.account()) !== target) throw new BaiduError('account')
  const { size } = await client.range(remote,0,1)
  return new NetdiskReader(client,remote,size)
}

export function nativeDownload(client: Client, remote: string, size: number, signal: AbortSignal) {
  const reader = new NetdiskReader(client,remote,size)
  let position = 0
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(out) {
      signal.throwIfAborted()
      if (position >= size) { out.close(); return }
      const part = await reader.readUint8Array(position, Math.min(3 * chunkSize, size - position))
      signal.throwIfAborted()
      position += part.byteLength
      out.enqueue(part)
    }
  })
  return new Response(stream, { headers: { 'content-length': String(size) } })
}
