import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { createError, getHeader, type H3Event } from 'h3'
import { browserTarget } from '../../extensions/runtime.mjs'
import { accountSteps, forumIssues, imageIssues, sessionStates, type BrowserSession, type SessionSettings, type SessionSource } from '../../shared/utils/browser-sessions'
import { isLoopbackHost } from '../utils/loopback'
import { isOwner, ownerSessionBinding, requireOwner } from '../utils/auth'
import { extensionManager, invokeSource } from './extensions'
import { dataRoot, writeAtomic } from './storage'
import { verificationTarget, waitingBySource } from './source-access'

const permissionFile = () => resolve(dataRoot(), 'settings/browser-sessions.json')
const pending = new Map<string, Promise<BrowserSession>>()
type SessionAction = 'open' | 'close' | 'status'
type Viewport = {width:number,height:number}
const actions = new Map<string, SessionAction>()

// Only the lightbox that opened a photo may finish or cancel its load.
// Keep this handle out of ordinary status responses, URLs and source RPCs.
const selections = new Map<string, { owner:string; timer:NodeJS.Timeout }>()
function releaseSelection(key:string) {
  clearTimeout(selections.get(key)?.timer)
  selections.delete(key)
}
function keepSelection(key:string, owner:string, baseUrl:string, profile:string) {
  releaseSelection(key)
  // A page can be discarded by iOS without delivering a close event. Never
  // apply this timeout to a browser opened manually in Settings.
  const expire = async () => {
    if (selections.get(key)!==entry) return
    const busy=pending.get(key)
    if (busy) { await busy.catch(()=>{}); return void expire() }
    releaseSelection(key)
    const closing=request(key,'close',baseUrl,profile).finally(()=>{
      pending.delete(key)
      actions.delete(key)
    })
    actions.set(key,'close')
    pending.set(key,closing)
    await closing.catch(()=>{})
  }
  const entry={owner,timer:setTimeout(expire,60_000)}
  entry.timer.unref()
  selections.set(key,entry)
}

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
    const engine = item.settings?.browserEngine
    sources.push({ id, name, icon, host: URL.canParse(baseUrl) ? new URL(baseUrl).hostname : '',
      verificationView: item.manifest.verificationView === true, engine,
      waiting:waiting.get(id) || 0, enabled: item.enabled, running: permissions.owner && (item.running || pending.has(id)) })
    for (const target of item.manifest.browserTargets || []) {
      const key = id + '~' + target.id
      // Only offer the fixed test image from the signed source. No URL from a
      // live tab, query string, per-image token or browser session is exposed.
      const url = new URL(target.baseUrl)
      const testImageUrl = permissions.owner && item.enabled && target.media && url.protocol === 'https:' &&
        !url.username && !url.password && !url.port && /^\/img\/[a-zA-Z0-9_-]{4,80}\/?$/.test(url.pathname)
        ? url.origin + url.pathname : undefined
      sources.push({ id:key, parent:id, name:target.name, icon:target.icon, host:url.hostname, testImageUrl,
        verificationView:item.manifest.verificationView === true,
        engine:target.media && item.settings?.imageBrowser==='Windows WebView2' ? item.settings.imageBrowser : engine,
        media:target.media, waiting:0,
        enabled:item.enabled, running:permissions.owner && (item.running || pending.has(key)) })
    }
  }
  return { ...permissions, sources: sources.sort((a,b) => a.name.localeCompare(b.name)) }
}

// The window can close without ending the source's persistent sign-in. Retain
// only when the source actually reported READY. Never read profile contents.
const readyTimes = new Map<string, number | null>()
const readyWindows = new Set<string>()
function profileKey(source: string, engine?: string) {
  if (!engine || engine === 'Chromium') return source
  return source + '.' + createHash('sha256').update(engine).digest('hex').slice(0,16)
}
export async function recordForumSession(source: string, connected: boolean) {
  const { installed } = await extensionManager().list()
  source = profileKey(source, installed.find(item => item.manifest.id === source)?.settings?.browserEngine)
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
async function request(source: string, action: SessionAction, baseUrl: string, profile: string, mediaToken?: string, viewport?:Viewport, acceptImage=false, signIn=false): Promise<BrowserSession> {
  if (action === 'close') {
    const current = await request(source,'status',baseUrl,profile)
    if (current.status === 'CLOSED') return current
    if (!current.canClose) throw createError({ statusCode:409, statusMessage:'Close the source window on the host PC.' })
  }
  try {
    const [id, target] = source.split('~')
    const hint = !signIn && !target && action === 'open' ? await verificationTarget(id!,baseUrl) : undefined
    const result = await invokeSource(id!, 'browser', { action, ...(signIn && {signIn:true}), ...(hint && { verificationUrl:hint }),
      ...(target && {target}), ...(mediaToken && {mediaToken}), ...(viewport && {viewport}), ...(acceptImage && {acceptImage}) })
    const status = sessionStates.find(s => s === result?.status) || 'ERROR'
    const safe = await state(profile,status,result?.canClose === true)
    if (id==='wtr-lab' && !target && safe.canClose && accountSteps.includes(result?.accountStep)) safe.accountStep=result.accountStep
    if (!target && safe.canClose && status !== 'READY' && forumIssues.some(issue => issue === result?.forumIssue)) safe.forumIssue = result.forumIssue
    if (target && status === 'VERIFICATION_REQUIRED' && imageIssues.some(issue => issue === result?.imageIssue)) safe.imageIssue = result.imageIssue
    if (target && status !== 'READY' && result?.imagePaused === true) safe.imagePaused = true
    if (target && action === 'close' && status === 'CLOSED' && typeof result?.imageReady === 'boolean') safe.imageReady = result.imageReady
    if (target && status==='READY' && [result.imageWidth,result.imageHeight].every(n=>Number.isSafeInteger(n)&&n>0&&n<100000)) {
      safe.imageWidth=result.imageWidth
      safe.imageHeight=result.imageHeight
    }
    if (acceptImage && safe.imageReady && typeof result?.imageToken==='string' &&
        /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(result.imageToken)) safe.imageToken=result.imageToken
    return safe
  } catch (error:any) {
    if (error?.data?.code === 'BROWSER_BUSY') {
      throw createError({statusCode:409,statusMessage:'Browser busy. Close the other verification window or wait for the current request to finish.'})
    }
    throw createError({ statusCode:502, statusMessage:'The source could not reach its browser session. Try again on the host PC.' })
  }
}

export async function manageSession(event: H3Event, source: string, action:SessionAction, mediaToken?: string, viewport?:Viewport, acceptImage=false, selection?:string, signIn=false): Promise<BrowserSession> {
  requireOwner(event)
  const settings = await browserPermissions(event)
  if ((action==='open' || action==='close' || selection) && !settings.canControl) {
    throw createError({ statusCode:403, statusMessage:'Remote browser control is off on this PC.' })
  }
  const { installed } = await extensionManager().list()
  const target = installed.find(item => browserTarget(item.manifest,source) && item.manifest.capabilities.includes('browser'))
  if (!target) throw createError({ statusCode:404, statusMessage:'This source does not manage a browser session.' })
  const media = browserTarget(target.manifest,source)?.media
  const nativeSession = source === target.manifest.id && target.manifest.verificationView === true &&
    target.settings?.browserEngine === 'Windows WebView2'
  if ((mediaToken || viewport) && (action !== 'open' || (media && target.manifest.mediaType !== 'FORUM') ||
    (!media && (!nativeSession || mediaToken)))) throw createError({statusCode:400, statusMessage:'Invalid media session.'})
  if (signIn && (action!=='open' || source!=='wtr-lab' || !nativeSession || target.manifest.baseUrl!=='https://wtr-lab.com' ||
      mediaToken || selection || acceptImage)) throw createError({statusCode:400,statusMessage:'Invalid sign-in action.'})
  const nativeGallery=media && (target.settings?.imageBrowser==='Windows WebView2' ||
    target.settings?.imageBrowser==='Use forum browser' && target.settings?.browserEngine==='Windows WebView2')
  if (acceptImage && (action!=='close' || !nativeGallery || target.manifest.mediaType!=='FORUM'))
    throw createError({statusCode:400,statusMessage:'Invalid image action.'})
  if (selection && (!nativeGallery || target.manifest.mediaType!=='FORUM' || !target.manifest.verificationView ||
    (action==='open' && (!mediaToken || !viewport)))) throw createError({statusCode:400,statusMessage:'Invalid selected photo.'})
  const key=source
  const owner=selection && createHash('sha256').update(JSON.stringify([ownerSessionBinding(event),key,selection])).digest('hex')
  if (owner && action!=='open' && selections.get(key)?.owner!==owner)
    throw createError({statusCode:410,statusMessage:'The selected photo has changed.'})
  const profile=profileKey(source,nativeGallery ? 'Windows WebView2' : target.settings?.browserEngine)
  if (!target.enabled) throw createError({ statusCode:409, statusMessage:'Enable this source in Browse first.' })
  // Checking an idle source should never start an extension or open a window.
  if ((action==='status' || action==='close') && !target.running && !pending.has(key)) {
    releaseSelection(key)
    return state(profile,'CLOSED')
  }
  const known = pending.get(key)
  if (known) {
    if (action==='status') {
      const {imageToken:_,...state}=await known
      return state
    }
    if (actions.get(key)===action && !mediaToken && !nativeGallery && !signIn) return known
    if (actions.get(key)==='status') {
      await known.catch(() => {})
      return manageSession(event,source,action,mediaToken,viewport,acceptImage,selection,signIn)
    }
    throw createError({ statusCode:409, statusMessage:'A browser action is already in progress.' })
  }
  async function perform() {
    const baseUrl=target!.manifest.baseUrl
    if (owner && action==='open' && target!.running) {
      const current=await request(source,'status',baseUrl,profile)
      if (current.status!=='CLOSED') throw createError({statusCode:409,statusMessage:'Another photo is open.'})
    }
    const result=await request(source,action,baseUrl,profile,mediaToken,viewport,acceptImage,signIn)
    if (result.status==='CLOSED' || (action==='open' && !owner)) releaseSelection(key)
    else if (owner && result.canClose) keepSelection(key,owner,baseUrl,profile)
    return result
  }
  const running = perform().finally(() => { pending.delete(key); actions.delete(key) })
  actions.set(key,action)
  pending.set(key,running)
  return running
}
