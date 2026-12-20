import { createApp, createError, defineEventHandler, setHeader, toNodeListener } from 'h3'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { readFileSync } from 'node:fs'

const remote = vi.hoisted(() => ({
  r2Client: vi.fn(async () => ({ identity: 'owner', bucket: 'sample-bucket', list: async () =>
    '<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>1</KeyCount><Contents><Size>1700</Size></Contents></ListBucketResult>'
  })),
  requireOwner: vi.fn((event: any) => {
    if (event.node.req.headers.cookie !== 'test-session=owner') throw createError({ statusCode: 401 })
  })
}))
vi.mock('../server/services/r2-client', () => ({ r2Client: remote.r2Client }))
vi.mock('../server/utils/auth', () => ({ requireOwner: remote.requireOwner }))
afterEach(() => vi.unstubAllGlobals())

describe('R2 usage HTTP contract', () => {
  it('rejects guests before contacting R2 and returns a nonblocking snapshot to owners', async () => {
    vi.stubGlobal('defineEventHandler', defineEventHandler)
    vi.stubGlobal('setHeader', setHeader)
    const { default: handler } = await import('../server/api/settings/cloud/r2-usage.get')
    const app = createApp()
    app.use('/api/settings/cloud/r2-usage', handler)
    const server = createServer(toNodeListener(app)).listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw Error('Port unavailable')
      const url = 'http://127.0.0.1:' + address.port + '/api/settings/cloud/r2-usage'
      const guest = await fetch(url)
      expect(guest.status).toBe(401)
      expect(remote.r2Client).not.toHaveBeenCalled()
      const headers = { cookie: 'test-session=owner' }
      const initial = await fetch(url, { headers })
      expect(initial.headers.get('cache-control')).toBe('private, no-store')
      expect(await initial.json()).toMatchObject({ bucket: 'sample-bucket', usage: null, checking: true })
      const next = await fetch(url, { headers })
      expect(await next.json()).toMatchObject({ usage: { bytes: 1700, objects: 1 }, stale: false, unavailable: false, checking: false })
    } finally {
      await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
    }
  })
  it('compiles its shared Vue component', () => {
    const filename = 'components/R2BucketUsage.vue'
    const parsed = parse(readFileSync(filename, 'utf8'), { filename })
    expect(parsed.errors).toEqual([])
    const script = compileScript(parsed.descriptor, { id: 'usage-fixture' })
    const template = compileTemplate({ filename, id: 'usage-fixture', source: parsed.descriptor.template!.content,
      compilerOptions: { bindingMetadata: script.bindings } })
    expect(template.errors).toEqual([])
    expect(template.code).toContain('R2 bucket usage')
    expect(template.code).toContain('Last known usage')
  })
})
