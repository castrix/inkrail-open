import { afterEach, expect, it, vi } from 'vitest'
import { deflateRawSync } from 'node:zlib'
import { buffer } from 'node:stream/consumers'
import { readMemberRange } from '../server/services/reader-media'
import { baiduClient } from '../server/services/baidu-client'
import * as transport from '../server/services/baidu-transport'
import { nativeDownload, NetdiskReader } from '../server/services/baidu-session-read'

vi.mock('../server/lib/prisma', () => ({ default: {} }))
afterEach(() => { vi.restoreAllMocks() })

it.each([0,8])('reads an exact video range from a ZIP with method %i', async method => {
  const bytes = Buffer.alloc(2 * 1024 * 1024 + 526)
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 191
  const packed = method ? deflateRawSync(bytes) : bytes
  const reader = { readUint8Array: vi.fn((at: number, length: number) => packed.subarray(at-34,at-34+length)) }
  const entry = { start:34, size:bytes.length, compressedSize:packed.length, method }
  const result = await buffer(readMemberRange(reader,entry,17003,17411))
  expect(result.equals(bytes.subarray(17003,17412))).toBe(true)
  if (!method) expect(reader.readUint8Array).toHaveBeenCalledWith(17037,409)
  const last = await buffer(readMemberRange(reader,entry,bytes.length-24,bytes.length-1))
  expect(last.equals(bytes.subarray(-24))).toBe(true)
})

it('refuses partial ranges and mislabeled uncompressed ZIP entries', async () => {
  const reader = { readUint8Array: () => Buffer.of(0) }
  const entry = { start:10, size:99, compressedSize:99, method:0 }
  await expect(buffer(readMemberRange(reader,entry,0,4))).rejects.toThrow('Incomplete')
  await expect(buffer(readMemberRange(reader,{...entry,size:98},0,4))).rejects.toThrow('Invalid')
})

it('uses ordered bounded ranges for Netdisk and stops on a size change', async () => {
  const chunk = 1024 * 1024
  const source = Buffer.concat([Buffer.alloc(chunk,1),Buffer.alloc(2*chunk,2),Buffer.alloc(123,3)])
  const client = baiduClient()
  const range = vi.spyOn(client,'range').mockImplementation(async (_path,at,n) => {
    expect(n).toBeLessThanOrEqual(chunk)
    return { size:source.length,data:source.subarray(at,at+n) }
  })
  const response = nativeDownload(client,'/demo',source.length,new AbortController().signal)
  expect(Buffer.from(await response.arrayBuffer()).equals(source)).toBe(true)
  expect(range).toHaveBeenCalledTimes(4)
  range.mockResolvedValueOnce({size:3,data:Buffer.alloc(2)})
  await expect(new NetdiskReader(client,'/demo',source.length).readUint8Array(0,2)).rejects.toMatchObject({kind:'changed'})
})

it('retries a concurrent Netdisk directory creation once, without accepting an unconfirmed file', async () => {
  const adapter = new transport.BaiduTransport('unused')
  vi.spyOn(transport, 'baiduTransport').mockReturnValue(adapter)
  const call = vi.spyOn(adapter,'call')
    .mockResolvedValueOnce({id:1,account:'345'})
    .mockRejectedValueOnce(new transport.BaiduError('remote:31061'))
    .mockResolvedValueOnce({id:3})
    .mockResolvedValueOnce({id:4})
    .mockRejectedValueOnce(new transport.BaiduError('remote:31061'))
    .mockResolvedValueOnce({id:6})
    .mockRejectedValueOnce(new transport.BaiduError('remote:31061'))
    .mockRejectedValueOnce(new transport.BaiduError('account'))
  const client = baiduClient()
  const send = () => client.upload('package.json','/fixture/package.json')
  await send()
  expect(call.mock.calls.map(([c]) => c.op)).toEqual(['account','upload','mkdir','upload'])
  await expect(send()).rejects.toMatchObject({ kind:'remote:31061' })
  await expect(send()).rejects.toMatchObject({ kind:'account' })
  expect(call).toHaveBeenCalledTimes(8)
})
