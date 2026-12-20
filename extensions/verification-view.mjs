import { createHash, randomUUID } from 'node:crypto'

const idleLimit = 20_000
const lifetime = 5 * 60_000
const fail = code => { throw Object.assign(new Error('Verification view unavailable'), { code }) }

// Lives in the source runner. Only hold a lease on the exact tab returned by
// the source, never a context, desktop, debugging socket or selectable URL.
export function createVerificationView(getTab) {
  let active
  let busy = false
  let restoring = Promise.resolve()

  function allowed(page, origin, target) {
    if (!page || page.isClosed() || page !== getTab(target)) return false
    const url = URL.parse(page.url())
    return url?.protocol === 'https:' && url.origin === origin && !url.username && !url.password
  }

  function stop(session) {
    if (active !== session) return restoring
    active = undefined
    clearTimeout(session.timer)
    const { page, initial } = session
    page.off('close', session.stop)
    page.off('framenavigated', session.navigate)
    if (session.resized && initial && !page.isClosed()) restoring = page.setViewportSize(initial).catch(() => {})
    return restoring
  }

  function check(session) {
    if (session !== active || !allowed(session.page, session.origin, session.target) || Date.now() >= session.until) {
      void stop(session)
      fail('VIEW_ENDED')
    }
    clearTimeout(session.timer)
    session.timer = setTimeout(session.stop, Math.min(idleLimit, session.until - Date.now()))
    session.timer.unref()
  }

  async function start({ origin, width, height, target }) {
    const page = getTab(target)
    if (!allowed(page, origin, target)) fail('VIEW_ENDED')
    if (active) await stop(active)
    await restoring
    if (!allowed(page, origin, target)) fail('VIEW_ENDED')
    const session = {
      page, origin, target, width, height, initial: page.viewportSize(), view: randomUUID(),
      revision: 0, until: Date.now() + lifetime,
      stop: () => stop(session),
      navigate: frame => {
        if (page.mainFrame() !== frame) return
        session.revision++
        session.frame = undefined
        if (!allowed(page, origin, target)) void stop(session)
      }
    }
    active = session
    page.once('close', session.stop)
    page.on('framenavigated', session.navigate)
    try {
      check(session)
      session.resized = session.initial?.width !== width || session.initial?.height !== height
      if (session.resized) await page.setViewportSize({ width, height })
      check(session)
      return { view: session.view }
    } catch (e) {
      await stop(session)
      throw e
    }
  }

  async function capture(session, previous, signal) {
    const revision = session.revision
    const bytes = await session.page.screenshot({ type: 'jpeg', quality: 84, scale: 'css', timeout: 3000 })
    check(session)
    if (signal.aborted || revision !== session.revision) fail('VIEW_CHANGED')
    if (!bytes.length || bytes.length > 1_048_576) fail('VIEW_FRAME')
    const digest = createHash('sha256').update(bytes).digest('hex')
    session.captured = Date.now()
    // An animation in the same document can change pixels under a finger
    // during a swipe. Only navigation or input invalidates the gesture.
    if (session.frame && previous === session.frame && digest === session.digest) return { same: true }
    session.digest = digest
    session.frame ||= randomUUID()
    return { frame: session.frame, jpeg: bytes.toString('base64') }
  }

  async function input(session, params, signal) {
    const { page, width, height } = session
    const viewport = page.viewportSize()
    if (!session.frame || params.frame !== session.frame || Date.now() - session.captured > 4000 ||
        viewport?.width !== width || viewport?.height !== height || signal.aborted) fail('VIEW_CHANGED')
    // Consume each frame once. Never replay input after a timeout or navigation.
    session.frame = undefined
    const x = Math.min(width - 1, Math.floor(params.x * width))
    const y = Math.min(height - 1, Math.floor(params.y * height))
    if (params.action === 'tap') await page.mouse.click(x, y)
    else {
      const revision = session.revision
      await page.mouse.move(x, y)
      check(session)
      if (revision !== session.revision || signal.aborted) fail('VIEW_CHANGED')
      await page.mouse.wheel(params.dx * width, params.dy * height)
    }
    return { ok: true }
  }

  return async (params, { signal }) => {
    const session = active
    if (params.action !== 'start' && (!session || session.view !== params.view || session.origin !== params.origin || session.target !== params.target)) fail('VIEW_ENDED')
    if (params.action === 'end') {
      await stop(session)
      return { ok: true }
    }
    if (busy) fail('VIEW_BUSY')
    busy = true
    try {
      if (params.action === 'start') return await start(params)
      check(session)
      if (params.action === 'frame') return await capture(session, params.frame, signal)
      if (params.action === 'tap' || params.action === 'scroll') return await input(session, params, signal)
      fail('VIEW_INVALID')
    } finally { busy = false }
  }
}
