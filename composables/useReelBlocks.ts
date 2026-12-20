import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { ofetch } from 'ofetch'
import { reelTagKey } from '~/shared/utils/reels'

const changed = 'inkrail:reel-blocks-changed'

export function useReelBlocks(source: Ref<string>, endpoint: Ref<string>) {
  const users = shallowRef<string[]>([])
  const tags = shallowRef<string[]>([])
  const blockedTags = computed(() => new Set(tags.value.map(reelTagKey)))
  const blocked = computed(() => new Set(users.value.map(user => user.toLowerCase())))
  const updating = ref(false), loading = ref(false), problem = ref('')
  const dialog = ref<{ username?: string; tag?: string; unblock?: boolean }>()
  let version = 0
  function accept(list: string[], dest = users) {
    if (list.length !== dest.value.length || list.some((name, i) => name !== dest.value[i])) dest.value = list
  }
  async function refresh() {
    if (!source.value || updating.value) return
    const id = ++version
    loading.value = true
    problem.value = ''
    try {
      const list = await ofetch<{ users: string[]; tags: string[] }>(endpoint.value + '/blocks?kind=all', { retry: 0 })
      if (version === id) { accept(list.users); accept(list.tags, tags) }
    } catch {
      if (version === id) problem.value = 'Could not load blocked users.'
    } finally {
      if (version === id) loading.value = false
    }
  }
  function open(username?: string) {
    problem.value = ''
    dialog.value = username ? { username, unblock: blocked.value.has(username.toLowerCase()) } : {}
    if (!username) void refresh()
  }
  function close() {
    if (!updating.value) dialog.value = undefined
  }
  function openTag(tag: string) {
    problem.value = ''
    dialog.value = { tag, unblock: blockedTags.value.has(reelTagKey(tag)) }
  }
  async function change(username: string, block: boolean, isTag = false) {
    if (updating.value || !source.value) return false
    const id = ++version
    loading.value = false
    updating.value = true
    problem.value = ''
    try {
      const list = await ofetch<string[]>(endpoint.value + '/blocks', {
        method: 'POST', body: isTag ? { tag: username, blocked: block } : { username, blocked: block }, retry: 0
      })
      if (version !== id) return false
      accept(list, isTag ? tags : users)
      if (dialog.value?.username || dialog.value?.tag) dialog.value = undefined
      // Notify other tabs without putting the blocked handles into local storage.
      try { localStorage.setItem(changed, String(Date.now())) } catch { /* Refreshed on resume. */ }
      return true
    } catch (cause: any) {
      if (version === id) problem.value = cause?.statusCode === 400 ? 'Enter a valid username or tag.' : 'Could not update your block list.'
      return false
    } finally {
      if (version === id) updating.value = false
    }
  }
  function onStorage(event: StorageEvent) {
    if (event.key === changed) void refresh()
  }
  function resume() {
    if (!document.hidden) void refresh()
  }
  onMounted(() => {
    watch(source, () => { void refresh() }, { immediate: true })
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('storage', onStorage)
  })
  onBeforeUnmount(() => {
    ++version
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('storage', onStorage)
  })
  return { users, tags, blocked, blockedTags, loading, updating, problem, dialog, refresh, open, openTag, close, change }
}
