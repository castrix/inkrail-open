import { ref, shallowRef, computed, watch, nextTick, onMounted, onBeforeUnmount, type Ref } from 'vue'
import { ofetch } from 'ofetch'
import { useReelBlocks } from './useReelBlocks'
import { defaultReelFilters, matchesReel, reelLink, reelModes, reelSearch, reelTarget, reelTags, reelTagKey, withReelTags, reelFilterQuery,
  type ReelEntry, type ReelFeed, type ReelFilters, type ReelTarget, type ReelShelf } from '~/shared/utils/reels'

type Response = ReelFeed & { source?: string; name?: string; username?: string; before?: number; shelf?: ReelShelf }
const value = (input: unknown) => typeof input === 'string' ? input : ''

export function useReelFeed(source: Ref<string>, slug?: string) {
  const route = useRoute()
  const router = useRouter()
  const explore = computed(() => !slug && route.path.endsWith('/explore'))
  const grid = computed(() => slug ? route.query.view === 'grid' : explore.value && route.query.play !== '1')
  const gridLink = computed(() => {
    if (slug) {
      // Keep one key even when a tab appends downloaded=1 after view=grid.
      const { view, ...query } = route.query
      return { path: route.path, query: { view: 'grid', ...query } }
    }
    return {
      path: '/sources/' + encodeURIComponent(source.value) + '/explore',
      query: target.value.mode === 'clip' ? {} : { ...route.query, play: undefined }
    }
  })
  const sourceName = ref(''), owner = ref('')
  const collectionShelf = ref<ReelShelf>()
  const target = computed(() => {
    const { q, order, mode } = route.query
    const chosen = reelModes.find(m => m === mode)
    const base = chosen ? reelTarget(chosen, value(q), value(order)) : reelSearch(value(q), value(order))
    return route.query.tags && base.mode !== 'clip' ? withReelTags(base, value(route.query.tags).split(',')) : base
  })
  const downloaded = computed(() => !!slug && route.query.downloaded === '1')
  const filters = computed<ReelFilters>(() => {
    const { audio, orientation, duration, verified } = route.query
    return {
      audio: audio === 'silent' || audio === 'sound' ? audio : 'all',
      duration: duration === 'short' || duration === 'medium' || duration === 'long' ? duration : 'all',
      orientation: orientation === 'portrait' || orientation === 'landscape' || orientation === 'square' ? orientation : 'all',
      verified: verified === '1'
    }
  })
  const filterCount = computed(() => Object.keys(defaultReelFilters).filter(key =>
    filters.value[key as keyof ReelFilters] !== defaultReelFilters[key as keyof ReelFilters]).length +
    Number(target.value.order !== reelTarget(target.value.mode, target.value.q).order))
  function go(next: ReelTarget, selected: ReelFilters = defaultReelFilters, saved = false) {
    const link = saved && slug ? { path: route.path, query: { ...(downloaded.value && { downloaded: '1' }), ...(grid.value && { view: 'grid' }) } } : reelLink(source.value, next, grid.value)
    return router.push({ path: link.path, query: { ...link.query, ...reelFilterQuery(selected) } })
  }
  const track = ref<HTMLDivElement>()
  const index = ref(0), entries = shallowRef<ReelEntry[]>([]), related = ref<string[]>([])
  const busy = ref(false), more = ref(true), error = ref(''), limited = ref(false)
  const active = computed(() => entries.value[index.value])
  const seen = new Set<string>()
  const positions = new Map<string, { index: number; entries: ReelEntry[]; related: string[]; page: number; more: boolean; before?: number }>()
  let before: number | undefined
  let page = 0, activeKey = '', controller: AbortController | undefined
  let frame = 0, height = 0
  let resize: ResizeObserver | undefined
  const endpoint = computed(() => '/api/sources/' + encodeURIComponent(source.value) + '/reels')
  const blocks = useReelBlocks(source, endpoint)
  const blockedCreator = computed(() => !slug && target.value.mode === 'creator' && blocks.blocked.value.has(target.value.q.toLowerCase()))
  const tagBlocked = (tag: string) => blocks.blockedTags.value.has(reelTagKey(tag))
  const blockedTag = computed(() => !slug && reelTags(target.value).find(tagBlocked))
  const required = computed(() => target.value.tags ? reelTags(target.value).map(reelTagKey) : [])
  const hidden = (clip: ReelEntry) => !slug && (blocks.blocked.value.has(clip.username.toLowerCase())
    || clip.tags.some(tagBlocked) || required.value.some(key => !clip.tags.some(tag => reelTagKey(tag) === key)))
  function playAt(position: number) {
    if (!grid.value || !entries.value[position]) return
    index.value = position
    const query = slug ? { ...route.query, view: undefined } : { ...route.query, play: '1' }
    const link = { path: route.path, query }
    if (slug && window.history.state?.back === router.resolve(link).fullPath) return router.back()
    return router.push(link)
  }
  function showGrid() {
    if ((slug || explore.value) && window.history.state?.back === router.resolve(gridLink.value).fullPath) return router.back()
    return router.push(gridLink.value)
  }
  function align(next: number, animate = true) {
    const el = track.value
    if (!el) return
    const smooth = animate && !matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: Math.max(0, next) * el.clientHeight, behavior: smooth ? 'smooth' : 'instant' })
  }
  // A touch fling can stop between two slides without a native snap or scrollend.
  // Wait until the finger is up and scrolling is idle, preserving native momentum.
  let settleTimer = 0
  function cancelSettle() {
    window.clearTimeout(settleTimer)
    settleTimer = 0
  }
  function settle() {
    cancelSettle()
    settleTimer = window.setTimeout(() => {
      settleTimer = 0
      const el = track.value
      if (!height || el?.clientHeight !== height || !active.value) return
      if (Math.abs(el.scrollTop - index.value * height) > 1) align(index.value)
    }, 140)
  }
  function touch(event: TouchEvent) {
    if (event.touches.length) cancelSettle()
    else settle()
  }
  function scroll() {
    if (settleTimer) settle()
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const el = track.value
      // WebKit can deliver scroll before ResizeObserver when the phone rotates.
      // The old pixel offset still belongs to the current clip until we realign.
      if (!height || el?.clientHeight !== height) return
      index.value = Math.max(0, Math.min(entries.value.length - 1, Math.round(el.scrollTop / height)))
    })
  }
  function move(step: 1 | -1) {
    if (index.value + step >= entries.value.length) {
      if (more.value && !busy.value) void load()
      return
    }
    align(index.value + step)
  }
  async function load() {
    if (busy.value || !more.value || blockedTag.value || blockedCreator.value) return
    const request = controller = new AbortController()
    busy.value = true
    limited.value = false
    error.value = ''
    try {
      // Some result pages are entirely promoted, duplicate or filtered. Bound
      // automatic lookahead and offer a manual continuation for very rare filters.
      for (let attempt = 0; attempt < 4; attempt++) {
        const { mode, q, order } = target.value
        const query = slug ? { downloaded: downloaded.value ? '1' : '0', before } : { mode, q, order }
        const data = await ofetch<Response>(slug ? '/api/reels/' + encodeURIComponent(slug) : endpoint.value, {
          query: { ...query, page: page + 1 }, signal: request.signal, retry: 0
        })
        if (request.signal.aborted) return
        if (data.source) source.value = data.source
        if (data.name) sourceName.value = data.name
        if (data.username) owner.value = data.username
        if (slug) { before = data.before; collectionShelf.value = data.shelf }
        if (data.related.length) related.value = data.related.filter(tag => !tagBlocked(tag))
        const incoming = data.clips.filter(clip => {
          if (hidden(clip) || seen.has(clip.id) || !matchesReel(clip, filters.value)) return false
          seen.add(clip.id)
          return true
        })
        page = data.page
        more.value = data.hasNext && page < 10000
        if (incoming.length) entries.value = entries.value.concat(incoming)
        if (!more.value || (incoming.length && entries.value.length - index.value > 4)) return
      }
      limited.value = more.value
    } catch (cause: any) {
      if (!request.signal.aborted) error.value = cause?.data?.data?.message || cause?.data?.statusMessage || 'Could not load clips.'
    } finally {
      if (request === controller) busy.value = false
    }
  }
  function prefetch() {
    if (more.value && !limited.value && !error.value && entries.value.length - index.value <= 4) void load()
  }
  async function reset(key: string) {
    if (activeKey && entries.value.length) {
      positions.set(activeKey, { index: index.value, entries: entries.value, related: related.value, page, more: more.value, before })
      if (positions.size > 5) positions.delete(positions.keys().next().value!)
    }
    activeKey = key
    controller?.abort()
    cancelAnimationFrame(frame)
    frame = 0
    const previous = positions.get(key)
    positions.delete(key)
    busy.value = limited.value = false
    error.value = ''
    seen.clear()
    more.value = previous?.more ?? true
    page = previous?.page || 0
    before = previous?.before
    entries.value = previous?.entries || []
    related.value = previous?.related || []
    index.value = previous?.index || 0
    for (const clip of entries.value) seen.add(clip.id)
    await nextTick()
    if (activeKey !== key) return
    align(index.value, false)
    prefetch()
  }
  function patchEntries(patch: (clip: ReelEntry) => void) {
    function update(row: ReelEntry) {
      const next = { ...row }
      patch(next)
      return next.local === row.local ? row : next
    }
    if (!slug) {
      for (const snapshot of positions.values()) snapshot.entries = snapshot.entries.map(update)
      entries.value = entries.value.map(update)
      return
    }
    // A management action can change membership in both Saved and Downloads.
    // The cursor remains stable even when we remove rows above the next page.
    const updated = entries.value.map(update)
    if (!updated.some((row, i) => row !== entries.value[i])) return
    positions.clear()
    const keep = (clip: ReelEntry) => !!clip.local.pageId && (!downloaded.value || clip.local.downloaded)
    const kept = updated.filter(keep)
    if (kept.length === updated.length) { entries.value = kept; return }
    const next = updated.slice(0, index.value).filter(keep).length
    cancelAnimationFrame(frame)
    frame = 0
    entries.value = kept
    index.value = Math.max(0, Math.min(next, kept.length - 1))
    void nextTick(() => { align(index.value, false); prefetch() })
  }
  watch([blocks.blocked, blocks.blockedTags], async ([next, tags], [previous, oldTags]) => {
    if (slug || !activeKey) return
    // A blocked creator must also disappear from back navigation and from a page already in flight.
    positions.clear()
    if ([...previous].some(name => !next.has(name)) || [...oldTags].some(tag => !tags.has(tag))) {
      const key = activeKey
      activeKey = ''
      await reset(key)
      return
    }
    related.value = related.value.filter(tag => !tagBlocked(tag))
    if (blockedCreator.value || blockedTag.value) {
      controller?.abort()
      more.value = limited.value = busy.value = false
      error.value = ''
    }
    const filtered = entries.value.filter(clip => !hidden(clip))
    if (filtered.length === entries.value.length) return
    const before = entries.value.slice(0, index.value).filter(clip => !hidden(clip)).length
    cancelAnimationFrame(frame)
    frame = 0
    entries.value = filtered
    index.value = Math.max(0, Math.min(before, filtered.length - 1))
    await nextTick()
    align(index.value, false)
    prefetch()
  })
  onMounted(() => {
    // The initial observer notification can arrive after the first swipe and cancel it.
    resize = new ResizeObserver(() => {
      const next = track.value?.clientHeight
      if (!next || next === height) return
      height = next
      align(index.value, false)
    })
    watch(track, (el, _, onCleanup) => {
      if (!el) return
      height = el.clientHeight
      resize?.observe(el)
      align(index.value, false)
      const gestures = ['touchstart', 'touchend', 'touchcancel'] as const
      for (const name of gestures) el.addEventListener(name, touch, { passive: true })
      onCleanup(() => {
        cancelSettle()
        resize?.unobserve(el)
        for (const name of gestures) el.removeEventListener(name, touch)
      })
    }, { immediate: true, flush: 'post' })
    // Opening a tile changes only the presentation. Keep this exact feed and its scroll position.
    watch(() => slug || explore.value ? router.resolve(gridLink.value).fullPath : route.fullPath,
      key => { void reset(key) }, { immediate: true })
    watch(index, prefetch)
  })
  onBeforeUnmount(() => { controller?.abort(); resize?.disconnect(); cancelAnimationFrame(frame) })
  return { active, index, entries, busy, more, limited, error, related, track, endpoint, owner, sourceName, filters,
    downloaded, collectionShelf, target, filterCount, go, load, scroll, move, patchEntries, grid, explore, playAt, showGrid, blocks, blockedCreator, blockedTag }
}
