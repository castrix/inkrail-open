import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'
import { getCookie, getHeader, getRequestURL, setCookie } from 'h3'

const COOKIE_NAME = 'inkrail_session'
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30
const sessionSecret = () => process.env.OWNER_SESSION_SECRET || useRuntimeConfig().ownerSessionSecret
const secureRequest = (event: H3Event) => getHeader(event, 'x-forwarded-proto') === 'https' || getRequestURL(event).protocol === 'https:'

export function authBypassEnabled() {
  const flag = process.env.NITRO_AUTH_BYPASS ?? process.env.NUXT_AUTH_BYPASS ?? process.env.AUTH_BYPASS
  return flag === undefined ? useRuntimeConfig().authBypass === true : flag === 'true'
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function signature(expires: string, secret: string) {
  return createHmac('sha256', secret).update(`inkrail:${expires}`).digest('hex')
}

export function passwordMatches(password: string) {
  const expected = process.env.OWNER_PASSWORD || useRuntimeConfig().ownerPassword
  if (!expected || sessionSecret().length < 32) throw createError({ statusCode: 503, statusMessage: 'Run npm run setup before signing in' })
  return safeEqual(createHmac('sha256', 'inkrail-password').update(password).digest('hex'), createHmac('sha256', 'inkrail-password').update(expected).digest('hex'))
}

export function createOwnerSession(event: H3Event) {
  const expires = String(Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS)
  const secret = sessionSecret()
  setCookie(event, COOKIE_NAME, `${expires}.${signature(expires, secret)}`, {
    httpOnly: true,
    secure: secureRequest(event),
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE_SECONDS
  })
}

export function clearOwnerSession(event: H3Event) {
  setCookie(event, COOKIE_NAME, '', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 0 })
}

export function isOwner(event: H3Event) {
  if (authBypassEnabled()) return true
  const value = getCookie(event, COOKIE_NAME)
  if (!value) return false
  const [expires, provided] = value.split('.')
  if (sessionSecret().length < 32 || !expires || !provided || !Number.isFinite(Number(expires)) || Number(expires) < Math.floor(Date.now() / 1000)) return false
  return safeEqual(provided, signature(expires, sessionSecret()))
}

// Browser views still need a per-device binding in passwordless
// mode. This random ID has no authority and cannot sign in when bypass is off.
export function ownerSessionBinding(event: H3Event) {
  requireOwner(event)
  if (!authBypassEnabled()) return COOKIE_NAME + '=' + getCookie(event, COOKIE_NAME)
  const secure = secureRequest(event)
  const name = secure ? '__Host-inkrail_device' : 'inkrail_device'
  const value = getCookie(event, name)
  if (value && /^[a-f0-9]{64}$/.test(value)) return name + '=' + value
  if (!event.context.inkrailDevice) {
    event.context.inkrailDevice = randomBytes(32).toString('hex')
    setCookie(event, name, event.context.inkrailDevice, { path: '/', httpOnly: true, secure, sameSite: 'lax' })
  }
  return name + '=' + event.context.inkrailDevice
}

export function requireOwner(event: H3Event) {
  if (!isOwner(event)) throw createError({ statusCode: 401, statusMessage: 'Locked' })
}
