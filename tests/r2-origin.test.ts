import { afterEach, expect, it, vi } from 'vitest'
import { checkR2Origin } from '../scripts/r2-origin'

const origin = 'https://100.64.0.1:4001'
const signed = 'https://storage.example.invalid/check?signature=private'
const client = { sign: vi.fn(async () => signed) }
const permitted = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'GET, HEAD',
  'Access-Control-Allow-Headers': 'Range'
}
const visible = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Expose-Headers': 'ETag, Content-Range',
  'Content-Range': 'bytes 0-0/16777216'
}
function mockRead(headers = visible, body = 'a', status = 206) {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 204, headers: permitted }))
    .mockResolvedValueOnce(new Response(body, { status, headers }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('checks the exact HTTPS origin with a preflight and one signed byte without sharing paths or credentials', async () => {
  const fetch = mockRead()
  const result = await checkR2Origin(client, origin + '/speedtest?target=cdn')
  expect(result).toEqual({ ok: true, origin, preflight: 204, read: 206, bytes: 1 })
  expect(client.sign).toHaveBeenCalledWith('inkrail/checks/read-16MiB-v1.bin', 120)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch.mock.calls[0]).toMatchObject([signed, {
    method: 'OPTIONS', credentials: 'omit', redirect: 'error',
    headers: { Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'range' }
  }])
  expect(fetch.mock.calls[1]).toMatchObject([signed, {
    credentials: 'omit', redirect: 'error', headers: { Origin: origin, Range: 'bytes=0-0' }
  }])
})

it.each(['http://100.64.0.1:4010', 'https://100.64.0.1', 'https://other.invalid'])('rejects preflight permission for %s', async other => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, {
    status: 204, headers: { ...permitted, 'Access-Control-Allow-Origin': other }
  }))
  vi.stubGlobal('fetch', fetch)
  expect(await checkR2Origin(client, origin)).toMatchObject({ ok: false, origin, problem: expect.stringContaining('preflight') })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('rejects a successful range when the browser cannot see the origin or Content-Range', async () => {
  mockRead({ ...visible, 'Access-Control-Allow-Origin': '' })
  expect(await checkR2Origin(client, origin)).toMatchObject({ ok: false, problem: expect.stringContaining('AllowedOrigins') })
  mockRead({ ...visible, 'Access-Control-Expose-Headers': 'ETag' })
  expect(await checkR2Origin(client, origin)).toMatchObject({ ok: false, problem: expect.stringContaining('ExposeHeaders') })
})

it('reports a denied range preflight without requesting the object', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 403 }))
  vi.stubGlobal('fetch', fetch)
  expect(await checkR2Origin(client, origin)).toMatchObject({ ok: false, problem: expect.stringContaining('403') })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('keeps signed URLs out of network failure reports', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error at ' + signed)))
  const result = await checkR2Origin(client, origin)
  expect(result.ok).toBe(false)
  expect(JSON.stringify(result)).not.toContain('signature')
})

it('rejects the wrong range, a truncated body, a whole file and a missing sample', async () => {
  mockRead({ ...visible, 'Content-Range': 'bytes 1-1/16777216' })
  expect((await checkR2Origin(client, origin)).ok).toBe(false)
  mockRead(visible, '')
  expect((await checkR2Origin(client, origin)).ok).toBe(false)
  mockRead(visible, 'whole file', 200)
  expect((await checkR2Origin(client, origin)).ok).toBe(false)
  mockRead(visible, '', 404)
  expect(await checkR2Origin(client, origin)).toMatchObject({ ok: false, problem: expect.stringContaining('sample') })
})

it.each(['invalid', 'file:///tmp', 'https://name:secret@example.org'])('rejects unsafe or invalid input before signing', async address => {
  expect((await checkR2Origin(client, address)).ok).toBe(false)
  expect(client.sign).not.toHaveBeenCalled()
})
