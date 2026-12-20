type Point = { x: number, y: number }
type Gesture = Point & ({ action: 'tap' } | { action: 'scroll', dx: number, dy: number })
type Stream = {
  view: string, frame?: string, controller: AbortController, busy: boolean, quiet: number,
  input?: Gesture & { frame: string }, timer?: ReturnType<typeof setTimeout>
}

// Pull only while this modal is visible. At most one image is in flight, and
// the server can answer with 204 when the displayed pixels haven't changed.
export function useVerificationView(source: string, open: ComputedRef<boolean>, confirmTap = false) {
  const path = '/api/sources/' + encodeURIComponent(source) + '/browser-view'
  const canvas = ref<HTMLCanvasElement>()
  const stage = ref<HTMLElement>()
  const live = ref(false)
  const issue = ref('')
  const notice = ref('')
  let stream: Stream | undefined
  let observer: ResizeObserver | undefined
  let resizing: ReturnType<typeof setTimeout> | undefined
  let message: ReturnType<typeof setTimeout> | undefined
  let size: { width: number; height: number } | undefined
  let mounted = false
  let paused = false

  function post(body: object, signal?: AbortSignal) {
    return fetch(path, {
      method: 'POST', cache: 'no-store', mode: 'same-origin', redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-inkrail-view': '1' },
      body: JSON.stringify(body), signal, keepalive: !signal
    })
  }

  function stop(reason = '') {
    const current = stream
    stream = undefined
    clearTimeout(resizing)
    clearTimeout(message)
    live.value = false
    notice.value = ''
    issue.value = reason
    if (canvas.value) canvas.value.width = 0
    if (!current) return
    current.controller.abort()
    clearTimeout(current.timer)
    if (current.view) void post({ action: 'end', view: current.view }).catch(() => {})
  }

  function alertBriefly(text: string) {
    notice.value = text
    clearTimeout(message)
    message = setTimeout(() => { notice.value = '' }, 2200)
  }

  function failed(status = 0) {
    if (status === 401 || status === 403) stop('View locked. Check owner sign-in and remote browser control.')
    else if (status === 410) stop('View ended. Reconnect if the source tab is still open on the PC.')
    else stop('Connection interrupted. Reconnect to see the current page.')
  }

  async function paint(current: Stream, response: Response) {
    const frame = response.headers.get('x-inkrail-frame')
    if (!frame || response.headers.get('content-type') !== 'image/jpeg') throw Error('Invalid frame')
    const url = URL.createObjectURL(await response.blob())
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      const target = canvas.value
      if (stream !== current || !target) return
      if (target.width !== image.naturalWidth) target.width = image.naturalWidth
      if (target.height !== image.naturalHeight) target.height = image.naturalHeight
      target.getContext('2d')!.drawImage(image, 0, 0)
      current.frame = frame
      live.value = true
    } finally { URL.revokeObjectURL(url) }
  }

  async function pump(current: Stream) {
    if (stream !== current || current.busy) return
    clearTimeout(current.timer)
    current.busy = true
    const input = current.input
    current.input = undefined
    const timeout = setTimeout(() => current.controller.abort(), 9000)
    let delay = 100
    try {
      const request = input || { action: 'frame', frame: current.frame }
      const response = await post({ ...request, view: current.view }, current.controller.signal)
      if (stream !== current) return
      if (response.status === 409 || response.status === 429) {
        if (input) alertBriefly('Page changed. Try again.')
        current.frame = undefined
      } else if (!response.ok) return failed(response.status)
      else if (input) {
        current.frame = undefined
        current.quiet = 0
        if (confirmTap && input.action === 'tap') alertBriefly('Tap delivered to the PC.')
        delay = 35
      } else if (response.status === 204) {
        current.quiet = Math.min(5, current.quiet + 1)
        delay = 100 + current.quiet * 80
      } else {
        current.quiet = 0
        await paint(current, response)
      }
    } catch {
      if (stream === current) failed()
    } finally {
      clearTimeout(timeout)
      current.busy = false
      if (stream === current) current.timer = setTimeout(() => void pump(current), current.input ? 0 : delay)
    }
  }

  function interact(input: Gesture, frame?: string) {
    if (!stream || !frame || frame !== stream.frame || stream.input) {
      if (live.value) alertBriefly('Page changed. Try again.')
      return false
    }
    stream.input = { ...input, frame }
    void pump(stream)
    return true
  }

  function dimensions() {
    const width = Math.min(960, Math.max(320, stage.value!.clientWidth))
    return {
      width,
      height: Math.min(1080, Math.max(160, Math.round(stage.value!.clientHeight * width / Math.max(1, stage.value!.clientWidth))))
    }
  }

  async function start() {
    stop()
    if (!mounted || !open.value || !stage.value) return
    if (document.hidden) return pause()
    paused = false
    const viewport = dimensions()
    size = viewport
    const current: Stream = { view: '', controller: new AbortController(), busy: false, quiet: 0 }
    stream = current
    const timeout = setTimeout(() => current.controller.abort(), 9000)
    try {
      // A final screenshot of the previous view can still be in progress.
      // Wait only for the LOCAL screen lease. Never reopen a source, reload
      // a document, or repeat a gesture when joining an existing PC tab.
      const lease = () => post({ action: 'start', ...viewport }, current.controller.signal)
      let response = await lease()
      for (const wait of [140,350,760]) {
        if (response.status !== 429 || stream !== current) break
        await new Promise(resolve => setTimeout(resolve,wait))
        if (stream !== current || !open.value || document.hidden) return
        response = await lease()
      }
      if (stream !== current) return
      if (!response.ok) return failed(response.status)
      current.view = (await response.json()).view
      if (stream === current) void pump(current)
    } catch {
      if (stream === current) failed()
    } finally { clearTimeout(timeout) }
  }

  function pause() {
    if (open.value) {
      paused = true
      stop('View paused while you were away.')
    }
  }
  function visibility() {
    if (document.hidden) pause()
    else if (paused && confirmTap && open.value) void start()
  }
  watch(open, (value: boolean) => { if (value) void start(); else stop() }, { flush: 'post' })
  onMounted(() => {
    mounted = true
    observer = new ResizeObserver(() => {
      clearTimeout(resizing)
      if (!stream || !size) return
      const next = dimensions()
      // A wrapped status line should not reset the live PC viewport.
      if (size.width === next.width && Math.abs(size.height - next.height) <= (confirmTap ? 40 : 0)) return
      resizing = setTimeout(start, 250)
    })
    observer.observe(stage.value!)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', pause)
    window.addEventListener('pageshow', visibility)
    void start()
  })
  onBeforeUnmount(() => {
    mounted = false
    stop()
    observer?.disconnect()
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', pause)
    window.removeEventListener('pageshow', visibility)
  })
  const viewport = () => stage.value?.clientWidth && stage.value?.clientHeight ? dimensions() : undefined
  return { canvas, stage, live, issue, notice, start, interact, viewport, currentFrame: () => stream?.frame }
}
