import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createError, createEvent, getResponseHeader } from 'h3'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { authBypassEnabled, isOwner, ownerSessionBinding, requireOwner } from '../server/utils/auth'

function request(cookie = '', secure = false) {
  const incoming = new IncomingMessage(new Socket())
  incoming.url = '/api/browser/sessions'
  incoming.headers = { host: 'localhost', cookie, 'x-forwarded-proto': secure ? 'https' : 'http' }
  return createEvent(incoming, new ServerResponse(incoming))
}

beforeEach(() => {
  vi.stubGlobal('useRuntimeConfig', () => ({ authBypass: false }))
  vi.stubGlobal('createError', createError)
  vi.stubEnv('OWNER_SESSION_SECRET', 'session-secret-for-fixtures-only'.repeat(2))
  for (const key of ['NITRO_AUTH_BYPASS', 'NUXT_AUTH_BYPASS', 'AUTH_BYPASS']) vi.stubEnv(key, undefined)
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

it('locks by default and only accepts an explicit true at the highest configured priority', () => {
  expect(isOwner(request())).toBe(false)
  expect(() => requireOwner(request('inkrail_session=expired'))).toThrow('Locked')
  for (const value of ['', '1', 'True', ' true ', 'false']) {
    vi.stubEnv('AUTH_BYPASS', value)
    expect(authBypassEnabled()).toBe(false)
  }
  vi.stubEnv('AUTH_BYPASS','true')
  expect(isOwner(request('inkrail_session=expired'))).toBe(true)
  vi.stubEnv('NUXT_AUTH_BYPASS','false')
  expect(isOwner(request())).toBe(false)
  vi.stubEnv('NITRO_AUTH_BYPASS','true')
  expect(isOwner(request())).toBe(true)
  vi.stubEnv('NITRO_AUTH_BYPASS','false')
  expect(isOwner(request())).toBe(false)
})

it.each([true,false])('binds a passwordless view to one browser without granting a session, HTTPS=%s', secure => {
  vi.stubEnv('AUTH_BYPASS','true')
  const a = request('inkrail_session=expired', secure)
  const binding = ownerSessionBinding(a)
  expect(binding).toMatch(secure ? /^__Host-inkrail_device=[a-f0-9]{64}$/ : /^inkrail_device=[a-f0-9]{64}$/)
  expect(ownerSessionBinding(a)).toBe(binding)
  expect(ownerSessionBinding(request(binding,secure))).toBe(binding)
  expect(ownerSessionBinding(request('',secure))).not.toBe(binding)
  const cookie = String(getResponseHeader(a,'set-cookie'))
  expect(cookie).toContain('HttpOnly')
  expect(cookie.includes('Secure')).toBe(secure)
  vi.stubEnv('AUTH_BYPASS','false')
  expect(isOwner(request(binding,secure))).toBe(false)
  expect(() => ownerSessionBinding(request(binding,secure))).toThrow('Locked')
})
