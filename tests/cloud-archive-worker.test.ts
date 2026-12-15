import { readFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { createContext, runInContext, runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'

const worker = readFileSync(new URL('../public/archive-worker.js', import.meta.url), 'utf8')
const bytes = Buffer.from('page content inside the original archive')

for (const provider of ['baidu', 'r2']) for (const method of [0, 8]) {
  it('reads a member range directly from ' + provider + ' using ZIP method ' + method, async () => {
    const compressed = method === 0 ? bytes : deflateRawSync(bytes)
    const remote = Buffer.concat([Buffer.alloc(80), compressed, Buffer.alloc(35)])
    const ranges: string[] = []
    const context = { Response, Request, TransformStream, DecompressionStream, self: { addEventListener() {} },
      fetch: async (url: string, init?: RequestInit) => {
        if (url.startsWith('/api/')) return Response.json({member:{provider,url:'https://cdn.example/zip',contentType:'image/jpeg',method,start:80,size:bytes.length,compressedSize:compressed.length}})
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

it('streams a same-origin Baidu download with its original filename and bounded ranges', async () => {
  const adapter = readFileSync(new URL('../public/baidu-transfer.js', import.meta.url), 'utf8')
  const origin = 'https://inkrail.test'
  const edge = 'https://nd1.baidupcs.com/zip'
  const payload = Buffer.alloc(3 * 1024 * 1024, 'a')
  payload[payload.length - 1] = 12
  const name = '図書 Café 12.zip'
  const seen: string[] = []
  type FetchEvent = { request: Request, respondWith: (v: Promise<Response>) => void }
  let listener!: (event: FetchEvent) => void
  const context = createContext({
    URL, Request, Response, AbortController, DOMException, ReadableStream, Uint8Array, TextEncoder, setTimeout, clearTimeout,
    self: {
      location: { origin },
      addEventListener(type: string, cb: typeof listener) { if (type === 'fetch') listener = cb }
    },
    importScripts(path: string) {
      if (path === '/baidu-transfer.js') runInContext(adapter, context)
    },
    fetch: async (href: string | URL, opts: RequestInit) => {
      if (href instanceof URL) {
        expect(href.origin).toBe(origin)
        expect(href.searchParams.get('transfer')).toBe('1')
        expect(opts.cache).toBe('no-store')
        return Response.json({ file: { name, urls:[edge], size:payload.length } })
      }
      expect(href).toBe(edge)
      expect(opts.credentials).toBe('omit')
      const range = new Headers(opts.headers).get('range')!
      seen.push(range)
      const [a,b] = range.slice(6).split('-').map(Number)
      return new Response(payload.subarray(a,b!+1), { status:206 })
    }
  })
  runInContext(worker, context)
  function send(url: string, headers?: HeadersInit) {
    let result: Promise<Response> | undefined
    listener({ request:new Request(url, { headers }), respondWith(v) { result = v } })
    return result
  }
  const url = origin + '/api/files?path=archives%2Fsample.zip&delivery=baidu'
  expect(send(url.replace(origin, 'https://example.net'))).toBeUndefined()
  expect(send(url, { range:'bytes=0-1' })).toBeUndefined()
  expect(send(origin + '/api/files?path=archives')).toBeUndefined()
  const download = await send(url)!
  const quoted = Buffer.from(name).toString('latin1')
  expect(download.headers.get('content-disposition')).toBe(`attachment; filename="${quoted}"; filename*=UTF-8''` + encodeURIComponent(name))
  const disposition = runInContext('attachment', context)
  expect(disposition("a'b(2).jpg")).toContain("filename*=UTF-8''a%27b%282%29.jpg")
  expect(disposition('bad/"name\r\n.zip')).toContain('filename="bad__name__.zip"')
  expect(download.headers.get('content-length')).toBe(String(payload.length))
  expect(download.headers.get('cache-control')).toContain('no-store')
  expect(payload.equals(Buffer.from(await download.arrayBuffer()))).toBe(true)
  expect(seen).toEqual(['bytes=0-1572863', 'bytes=1572864-3145727'])
})
