import { afterEach, expect, it, vi } from 'vitest'
import { galleryPreview, streamPreviews } from '../shared/utils/gallery-thumbnails'

afterEach(() => vi.unstubAllGlobals())

function response(...chunks: number[][]) {
  const body = new ReadableStream({ start(controller) {
    for (const part of chunks) controller.enqueue(Uint8Array.from(part))
    controller.close()
  } })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { headers: { 'content-type': 'application/octet-stream' } })))
}

it('only groups gallery thumbnails for the same encoded book path', () => {
  expect(galleryPreview('/api/manga/stream/demo/a%2Fb/31?thumbnail=1')).toEqual({ path: '/api/manga/previews/demo/a%2Fb', position: 31 })
  for (const url of ['/api/manga/stream/demo/book/1','/api/manga/stream/demo/book/1?thumbnail=1&chapter=8',
    '/api/manga/pages/1/image?v=3', '/api/sources/demo/cover/1', 'https://example.com/1']) {
    expect(galleryPreview(url)).toBeUndefined()
  }
})

it('decodes split headers and images, out of order, including an unavailable page', async () => {
  response([2,0], [0,0,4,255,216], [255,9, 1,0,0,0,0, 0,0,0,0,8,137], [80,78,71,13,10,26,10])
  const received: [number, Blob | null][] = []
  await streamPreviews('/demo', [10,11,12], new AbortController().signal, (i,blob)=>received.push([i,blob]))
  expect(received.map(([i,blob])=>[i,blob?.type])).toEqual([[2,'image/jpeg'],[1,undefined],[0,'image/png']])
  expect(new Uint8Array(await received[0]![1]!.arrayBuffer())).toEqual(Uint8Array.from([255,216,255,9]))
})

it.each([
  { data: [0,0,0,0,3,1], error:'Incomplete' },
  { data: [0,0,0], error:'Incomplete' },
  { data: [2,0,0,0,0], error:'Invalid' },
  { data: [0,255,255,255,255], error:'Invalid' },
  { data: [1,0,0,0,0,1,0,0,0,0], error:'Invalid' }
])('rejects a damaged frame $data', async ({ data, error }) => {
  response(data)
  await expect(streamPreviews('/demo', [1,2], new AbortController().signal, () => {})).rejects.toThrow(error)
})

it('does not paint another frame after cancellation', async () => {
  response([1,0,0,0,0,0,0,0,0,0])
  const controller = new AbortController()
  const receive = vi.fn(() => controller.abort())
  await expect(streamPreviews('/demo', [1,2], controller.signal, receive)).rejects.toThrow()
  expect(receive).toHaveBeenCalledOnce()
})
