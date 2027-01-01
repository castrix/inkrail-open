import { createApp, createError, defineEventHandler, setHeader, toNodeListener } from 'h3'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import { createOwnerSession } from '../server/utils/auth'

const remote = vi.hoisted(() => ({
  r2Client: vi.fn(async () => ({ identity: 'owner', bucket: 'sample-bucket', list: async () =>
    '<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>1</KeyCount><Contents><Size>1700</Size></Contents></ListBucketResult>'
  }))
}))
vi.mock('../server/services/r2-client', () => ({ r2Client: remote.r2Client }))
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('R2 usage HTTP contract', () => {
  it('returns the owner snapshot with bypass and requires a session again when disabled, even with a warm cache', async () => {
    const config: { authBypass?: boolean | string } = {}
    for (const name of ['AUTH_BYPASS','NUXT_AUTH_BYPASS','NITRO_AUTH_BYPASS']) vi.stubEnv(name,undefined)
    vi.stubEnv('OWNER_SESSION_SECRET','fixture-session-secret-'.repeat(2))
    vi.stubGlobal('createError', createError)
    vi.stubGlobal('useRuntimeConfig', () => config)
    vi.stubGlobal('defineEventHandler', defineEventHandler)
    vi.stubGlobal('setHeader', setHeader)
    const { default: handler } = await import('../server/api/settings/cloud/r2-usage.get')
    const app = createApp()
    app.use('/session', defineEventHandler(event => { createOwnerSession(event); return {} }))
    app.use('/api/settings/cloud/r2-usage', handler)
    const server = createServer(toNodeListener(app)).listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw Error('Port unavailable')
      const url = 'http://127.0.0.1:' + address.port + '/api/settings/cloud/r2-usage'
      for (const value of [undefined, false, 'false', 'true']) {
        config.authBypass = value
        expect((await fetch(url + '?authBypass=true')).status).toBe(401)
      }
      expect(remote.r2Client).not.toHaveBeenCalled()
      config.authBypass = true
      const initial = await fetch(url)
      expect(initial.status).toBe(200)
      expect(initial.headers.get('cache-control')).toBe('private, no-store')
      expect(await initial.json()).toMatchObject({ bucket: 'sample-bucket', usage: null, checking: true })
      const passwordless = await fetch(url, { headers: { cookie: 'inkrail_session=expired' } })
      expect(passwordless.status).toBe(200)
      expect(await passwordless.json()).toMatchObject({
        bucket: 'sample-bucket', usage: { bytes: 1700, objects: 1, checkedAt: expect.any(Number) },
        checking: false, stale: false, unavailable: false
      })
      const session = await fetch(new URL('/session',url))
      const headers = { cookie: session.headers.getSetCookie()[0]!.split(';')[0]! }
      const owner = await fetch(url, { headers })
      expect(await owner.json()).toMatchObject({ usage: { bytes: 1700, objects: 1 } })
      config.authBypass = false
      expect((await fetch(url)).status).toBe(401)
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
