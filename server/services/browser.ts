import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createError, getHeader, type H3Event } from 'h3'
import { sessionStates, type BrowserSession, type SessionSettings, type SessionSource } from '../../shared/utils/browser-sessions'
import { isLoopbackHost } from '../utils/loopback'
import { isOwner, requireOwner } from '../utils/auth'
import { extensionManager, invokeSource } from './extensions'
import { dataRoot, writeAtomic } from './storage'
import { verificationTarget, waitingBySource } from './source-access'

const permissionFile = () => resolve(dataRoot(), 'settings/browser-sessions.json')
const pending = new Map<string, Promise<BrowserSession>>()
type SessionAction = 'open' | 'close' | 'status'
const actions = new Map<string, SessionAction>()

// A reverse proxy on the same computer may also use a loopback connection.
// Both the host and the immediate peer must be local for local controls.
function onHost(event: H3Event) {
  if (getHeader(event, 'forwarded') || getHeader(event, 'x-forwarded-for') || getHeader(event, 'x-real-ip')) return false
  const forwardedHost = getHeader(event, 'x-forwarded-host')
  if (forwardedHost && !isLoopbackHost(forwardedHost)) return false
  const peer = event.node.req.socket?.remoteAddress || ''
  return isLoopbackHost(getHeader(event, 'host')) && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)
}
export async function browserPermissions(event: H3Event) {
  const owner = isOwner(event)
  const local = onHost(event)
  const setting = process.env.NUXT_REMOTE_BROWSER_CONTROL ?? process.env.REMOTE_BROWSER_CONTROL
  const managed = setting !== undefined || useRuntimeConfig(event).remoteBrowserControl === true
  let remoteEnabled = setting === undefined ? useRuntimeConfig(event).remoteBrowserControl === true : setting === 'true'
  if (!managed) {
    try { remoteEnabled = JSON.parse(await readFile(permissionFile(),'utf8')).remoteEnabled === true }
    catch { remoteEnabled = false }
  }
  return { owner, local, remoteEnabled, managed, canControl: owner && (local || remoteEnabled) }
}

export async function changeBrowserPermission(event: H3Event, remoteEnabled: boolean) {
  requireOwner(event)
  const permissions = await browserPermissions(event)
  if (!permissions.local || permissions.managed) {
    throw createError({ statusCode: 403, statusMessage: 'Change browser permissions on the host PC.' })
  }
  await writeAtomic(permissionFile(),JSON.stringify({ remoteEnabled }))
  return { remoteEnabled }
}

export async function sessionSettings(event: H3Event): Promise<SessionSettings> {
  const permissions = await browserPermissions(event)
  const { installed } = await extensionManager().list()
  const waiting = permissions.owner ? await waitingBySource() : new Map<string, number>()
  const sources: SessionSource[] = []
  for (const item of installed) {
    const { id, name, icon, baseUrl, capabilities } = item.manifest
    if (!capabilities.includes('browser')) continue
    sources.push({ id, name, icon, host: URL.canParse(baseUrl) ? new URL(baseUrl).hostname : '',
      waiting:waiting.get(id) || 0, enabled: item.enabled, running: permissions.owner && (item.running || pending.has(id)) })
  }
  return { ...permissions, sources: sources.sort((a,b) => a.name.localeCompare(b.name)) }
}

// The window can close without ending the source's persistent sign-in. Retain
// only when the source actually reported READY. Never read profile contents.
const readyTimes = new Map<string, number | null>()
const readyWindows = new Set<string>()
export async function recordForumSession(source: string, connected: boolean) {
  readyWindows.delete(source)
  const lastReadyAt = connected ? Date.now() : null
  readyTimes.set(source, lastReadyAt)
  const file = resolve(dataRoot(), 'settings', 'browser-ready', source + '.json')
  await writeAtomic(file, JSON.stringify({ lastReadyAt })).catch(() => {
    console.warn('[browser] Could not persist the last Ready time')
  })
}
async function state(source: string, status: BrowserSession['status'], canClose = false): Promise<BrowserSession> {
  const checkedAt = Date.now()
  const file = resolve(dataRoot(),'settings','browser-ready',source + '.json')
  if (!readyTimes.has(source)) {
    let saved: number | null = null
    try {
      const time = JSON.parse(await readFile(file,'utf8')).lastReadyAt
      if (Number.isSafeInteger(time) && time > 0 && time <= checkedAt) saved = time
    } catch { /* No previously recorded Ready check for this source. */ }
    readyTimes.set(source,saved)
  }
  if (status === 'READY' && !readyWindows.has(source)) {
    readyWindows.add(source)
    readyTimes.set(source,checkedAt)
    await writeAtomic(file,JSON.stringify({lastReadyAt:checkedAt})).catch(() => {
      console.warn('[browser] Could not persist the last Ready time')
    })
  } else if (status !== 'READY') readyWindows.delete(source)
  return {status, canClose:canClose && status !== 'CLOSED', checkedAt, lastReadyAt:readyTimes.get(source) ?? null}
}

// Only expose a normalized state. Session URLs, cookies, page titles and
// underlying automation errors may reveal private information about the user.
async function request(source: string, action: SessionAction, baseUrl: string): Promise<BrowserSession> {
  if (action === 'close') {
    const current = await request(source,'status',baseUrl)
    if (current.status === 'CLOSED') return current
    if (!current.canClose) throw createError({ statusCode:409, statusMessage:'Close the source window on the host PC.' })
  }
  try {
    const target = action === 'open' ? await verificationTarget(source,baseUrl) : undefined
    const result = await invokeSource(source, 'browser', target ? { action, verificationUrl:target } : { action })
    const status = sessionStates.find(s => s === result?.status) || 'ERROR'
    return state(source,status,result?.canClose === true)
  } catch {
    throw createError({ statusCode:502, statusMessage:'The source could not reach its browser session. Try again on the host PC.' })
  }
}

export async function manageSession(event: H3Event, source: string, action:SessionAction): Promise<BrowserSession> {
  requireOwner(event)
  const settings = await browserPermissions(event)
  if ((action==='open' || action==='close') && !settings.canControl) {
    throw createError({ statusCode:403, statusMessage:'Remote browser control is off on this PC.' })
  }
  const { installed } = await extensionManager().list()
  const target = installed.find(item => item.manifest.id === source && item.manifest.capabilities.includes('browser'))
  if (!target) throw createError({ statusCode:404, statusMessage:'This source does not manage a browser session.' })
  const key=source
  if (!target.enabled) throw createError({ statusCode:409, statusMessage:'Enable this source in Browse first.' })
  // Checking an idle source should never start an extension or open a window.
  if ((action==='status' || action==='close') && !target.running && !pending.has(key)) return state(key,'CLOSED')
  const known = pending.get(key)
  if (known) {
    if (actions.get(key)===action || action==='status') return known
    if (actions.get(key)==='status') {
      await known.catch(() => {})
      return manageSession(event,source,action)
    }
    throw createError({ statusCode:409, statusMessage:'A browser action is already in progress.' })
  }
  const running = request(source,action,target.manifest.baseUrl).finally(() => { pending.delete(key); actions.delete(key) })
  actions.set(key,action)
  pending.set(key,running)
  return running
}
