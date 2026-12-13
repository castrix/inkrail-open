import { readFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'

const worker = readFileSync(new URL('../public/archive-worker.js', import.meta.url), 'utf8')
const bytes = Buffer.from('page content inside the original archive')

for (const method of [0, 8]) {
  it('reads a member range directly from Baidu using ZIP method ' + method, async () => {
    const compressed = method === 0 ? bytes : deflateRawSync(bytes)
    const remote = Buffer.concat([Buffer.alloc(80), compressed, Buffer.alloc(35)])
    const ranges: string[] = []
    const context = { Response, Request, TransformStream, DecompressionStream, self: { addEventListener() {} },
      fetch: async (url: string, init?: RequestInit) => {
        if (url.startsWith('/api/')) return Response.json({member:{url:'https://cdn.example/zip',contentType:'image/jpeg',method,start:80,size:bytes.length,compressedSize:compressed.length}})
        const range = new Headers(init?.headers).get('range')!
        ranges.push(range)
        const [start,end] = range.slice(6).split('-').map(Number)
        return new Response(remote.subarray(start,end!+1),{status:206})
      } }
    const read = runInNewContext(worker + '\nreadEntry', context)
    const request = (range: string) => new Request('https://inkrail.test/api', {headers:{Range:range}})
    const result = await read(request('bytes=2-5'),'id','image')
    expect(result.status).toBe(206)
    expect(await result.text()).toBe(bytes.subarray(2,6).toString())
    expect(ranges).toEqual([method===0 ? 'bytes=82-85' : 'bytes=80-'+(79+compressed.length)])
    expect((await read(request('bytes=999999-'),'id','image')).status).toBe(416)
  })
}
