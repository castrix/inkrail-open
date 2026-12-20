import { ref, shallowRef, watch, reactive, onMounted, onBeforeUnmount, type Ref } from 'vue'
import { ofetch } from 'ofetch'
import type { ReelAction, ReelEntry, ReelShelf, ReelState } from '~/shared/utils/reels'

type Selection = { clip: ReelEntry; download: boolean }
type Shelf = ReelShelf & { isPrivate: boolean }

export function useReelSaves(endpoint: Ref<string>, source: Ref<string>, entries: Ref<ReelEntry[]>, patch: (apply: (clip: ReelEntry) => void) => void) {
  const cache = useState('library-pages-v2', () => ({}))
  const remembered = ref<ReelShelf>()
  const shelves = ref<Shelf[]>([])
  const picker = shallowRef<Selection>()
  const notice = ref(''), shelfError = ref('')
  const loading = ref(false)
  const saving = reactive(new Set<string>())
  const watching = new Set<string>()
  const removed = shallowRef<{ action: 'delete-downloads' | 'remove'; clips: ReelEntry[] }>()
  const manageError = ref('')
  const changeKey = 'inkrail:reel-library-changed'
  let revision = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let poll: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  function notify(message: string) {
    notice.value = message
    clearTimeout(timer)
    timer = setTimeout(() => { notice.value = '' }, 2600)
  }
  function schedule() {
    if (!disposed && watching.size && !poll) poll = setTimeout(check, 2300)
  }
  function broadcast() {
    cache.value = {}
    try { localStorage.setItem(changeKey, String(Date.now())) } catch { /* Private browsing. */ }
  }
  function applyStates(ids: string[], states: ReelState[]) {
    const queried = new Set(ids)
    const changed = new Map(states.map(state => [state.pageId, state]))
    for (const id of ids) {
      watching.delete(id)
      if (changed.get(id)?.job === 'queued') watching.add(id)
    }
    patch(clip => {
      const id = clip.local.pageId
      if (!id || !queried.has(id)) return
      const state = changed.get(id)
      if (!state) clip.local = { slug: clip.local.slug, shelf: clip.local.shelf }
      else if (!!clip.local.downloaded !== !!state.downloaded || clip.local.job !== state.job) {
        clip.local = { ...clip.local, downloaded: state.downloaded, job: state.job }
      }
    })
    schedule()
  }
  async function check() {
    const ids = [...watching].slice(0, 80)
    const version = revision
    try {
      if (document.hidden || !ids.length) return
      const states = await ofetch<ReelState[]>(endpoint.value + '/status', { query: { ids: ids.join(',') }, retry: 0 })
      if (disposed || version !== revision) return
      if (states.some(state => state.downloaded && entries.value.some(clip =>
        clip.local.pageId === state.pageId && clip.local.job === 'queued'))) broadcast()
      applyStates(ids, states)
    } catch { /* A temporary disconnect should not cancel a download. */ }
    finally { poll = undefined; schedule() }
  }
  async function manage(clips: ReelEntry[], action: ReelAction) {
    const slug = clips[0]?.local.slug
    if (!slug || !clips.length || clips.some(clip => clip.local.slug !== slug || !clip.local.pageId || saving.has(clip.id))) return
    const pageIds = clips.map(clip => clip.local.pageId!)
    clips.forEach(clip => saving.add(clip.id))
    manageError.value = ''
    try {
      const result = await ofetch<{ states?: ReelState[]; cleanupFailed?: number }>('/api/reels/' + encodeURIComponent(slug), {
        method: 'POST', body: { action, pageIds }, retry: 0
      })
      revision++
      broadcast()
      if (disposed) return
      const states = result.states ?? (action === 'remove' ? [] : pageIds.map(pageId => ({ pageId })))
      applyStates(pageIds, states)
      removed.value = undefined
      const count = clips.length
      const label = action === 'remove' ? 'Removed from library' : action === 'delete-downloads' ? 'Download deleted' : 'Download queued'
      notify(result.cleanupFailed ? 'Some files could not be cleared.' : count === 1 ? label : count + ' clips · ' + label)
    } catch (cause: any) {
      const message = cause?.data?.statusMessage || 'Could not update saved clips.'
      if (removed.value) manageError.value = message
      else notify(message)
    } finally { clips.forEach(clip => saving.delete(clip.id)) }
  }
  function request(clips: ReelEntry[], action: ReelAction) {
    if (!clips.length) return
    if (action === 'download') {
      const first = clips[0]!
      if (clips.length === 1 && (!first.local.saved || !first.local.pageId)) return select(first, true)
      return manage(clips, action)
    }
    manageError.value = ''
    removed.value = { clips, action }
  }
  function toggleDownload(clip: ReelEntry) {
    return request([clip], clip.local.downloaded ? 'delete-downloads' : 'download')
  }
  async function loadShelves() {
    loading.value = true
    shelfError.value = ''
    try {
      shelves.value = await ofetch<Shelf[]>('/api/libraries')
    } catch { shelfError.value = 'Could not load libraries.' }
    finally { loading.value = false }
  }
  async function select(clip: ReelEntry, download: boolean, choose = false) {
    if (saving.has(clip.id)) return
    if (!clip.local.shelf && (choose || !remembered.value)) {
      picker.value = { clip, download }
      await loadShelves()
    } else await save({ clip, download }, clip.local.shelf || remembered.value)
  }
  async function save(selection: Selection, shelf?: ReelShelf) {
    const { clip, download } = selection
    if (saving.has(clip.id)) return
    saving.add(clip.id)
    picker.value = undefined
    try {
      const state = await ofetch<ReelState>(endpoint.value + '/save', {
        method: 'POST', body: { id: clip.id, download, libraryId: shelf?.id }, retry: 0
      })
      if (!clip.local.shelf && state.shelf) remembered.value = state.shelf
      broadcast()
      patch(item => {
        if (clip.username.toLowerCase() !== item.username.toLowerCase()) return
        item.local = item.id === clip.id ? state : { ...item.local, shelf: state.shelf, slug: state.slug }
      })
      if (state.job === 'queued' && state.pageId) { watching.add(state.pageId); schedule() }
      notify(download ? state.downloaded ? 'Already downloaded' : 'Download queued · @' + clip.username
        : 'Saved @' + clip.username + ' · ' + state.shelf?.name)
    } catch (cause: any) {
      if (cause?.statusCode === 404) remembered.value = undefined
      notify(cause?.data?.data?.message || cause?.data?.statusMessage || 'Could not save this clip.')
    } finally { saving.delete(clip.id) }
  }
  async function createShelf(name: string, isPrivate: boolean) {
    if (!name.trim() || loading.value || !picker.value) return
    const selection = picker.value
    loading.value = true
    shelfError.value = ''
    try {
      const shelf = await ofetch<Shelf>('/api/libraries', { method: 'POST', body: { name: name.trim(), isPrivate } })
      if (picker.value === selection) await save(selection, shelf)
    } catch (cause: any) {
      shelfError.value = cause?.data?.statusMessage || 'Could not create a library.'
    } finally { loading.value = false }
  }
  function onStorage(event: StorageEvent) {
    if (event.key !== changeKey) return
    cache.value = {}
    for (const clip of entries.value) if (clip.local.pageId) watching.add(clip.local.pageId)
    schedule()
  }
  watch(entries, clips => {
    for (const clip of clips) if (clip.local.job === 'queued' && clip.local.pageId) watching.add(clip.local.pageId)
    schedule()
  })
  onMounted(() => {
    window.addEventListener('storage', onStorage)
    watch(source, async site => {
      if (!site) return
      try {
        const pref = await ofetch<{ remembered: boolean; name: string; libraryId: string }>('/api/libraries/preference', { query: { sourceSite: site } })
        if (pref.remembered && !remembered.value && source.value === site) remembered.value = { id: pref.libraryId, name: pref.name }
      } catch { /* Show the picker when the first destination is unknown. */ }
    }, { immediate: true })
  })
  onBeforeUnmount(() => {
    disposed = true
    window.removeEventListener('storage', onStorage)
    clearTimeout(timer)
    clearTimeout(poll)
  })
  return { notify, notice, picker, shelves, remembered, saving, loading, shelfError, loadShelves, select, save, createShelf,
    removed, manageError, manage, request, toggleDownload }
}
