<script setup lang="ts">
import { cloudUnavailable } from '~/shared/utils/cloud-bin'

type Entry = { id: string; label: string; deleteAt: number; canKeep: boolean; canOpen?: boolean; canPurge?: boolean; issue: string }
type Response = { items: Entry[]; total: number; offset: number; unavailable: number }
defineProps<{ title?: string }>()
const pageSize = 25
const offset = ref(0)
const confirmId = ref('')
const action = ref<'keep' | 'purge'>('keep')
const processing = ref('')
const message = ref('')
const endpoint = '/api/settings/cloud/r2-recently-deleted' as const
// The API returns only the owner's own deletion queue.
const { data, error, status, refresh } = useFetch<Response>(endpoint, {
  server: false, query: { offset }, dedupe: 'cancel'
})
const entries = computed<Entry[]>(() => {
  const current = data.value
  return current && current.offset === offset.value ? current.items : []
})
const earliest = computed(() => offset.value === 0 && entries.value.length
  ? Math.min(...entries.value.map((item: Entry) => item.deleteAt)) : null)
const date = (t: number) => new Date(t).toLocaleString(undefined, {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
})
const busy = computed(() => status.value === 'pending' || !!processing.value)
useVisiblePolling(() => {
  if (!busy.value && !confirmId.value) return refresh()
}, 30000)
function changePage(next: number) {
  confirmId.value = ''
  message.value = ''
  offset.value = next
}
function ask(item: Entry, next: 'keep' | 'purge') {
  confirmId.value = item.id
  action.value = next
  message.value = ''
}
async function submit(item: Entry) {
  const purge = action.value === 'purge'
  if (busy.value || !(purge ? item.canPurge : item.canKeep) || confirmId.value !== item.id) return
  processing.value = item.id
  confirmId.value = ''
  message.value = ''
  try {
    if (purge) {
      const result = await $fetch('/api/settings/cloud/r2-recently-deleted/purge', { method: 'POST', body: { id: item.id, deleteAt: item.deleteAt } })
      if (!result.queued) throw Error('Not queued')
      message.value = 'Immediate cloud deletion queued. It is not yet confirmed complete.'
    } else {
      const result = await $fetch(endpoint, { method: 'POST', body: { id: item.id, deleteAt: item.deleteAt } })
      if (!result.kept) throw Error('Not kept')
      message.value = 'Cloud deletion cancelled. No local file was restored.'
    }
  } catch (err) {
    const issue = err as { status?: number; statusCode?: number }
    const code = issue.statusCode || issue.status
    message.value = code === 409 ? 'This entry changed or cloud deletion is already in progress. Check the updated list.'
      : purge ? 'Could not confirm that immediate deletion was queued. Check the updated list before retrying.'
        : 'Could not confirm that the R2 copy was kept. Check the updated list before retrying.'
  } finally {
    await refresh()
    const current = data.value
    if (offset.value > 0 && current && current.offset === offset.value && !current.items.length) {
      offset.value = Math.max(0, offset.value - pageSize)
    }
    processing.value = ''
  }
}
</script>

<template>
  <section class="recently-deleted" aria-labelledby="r2-recently-deleted">
    <header>
      <div class="bin-heading">
        <h3 id="r2-recently-deleted">{{ title || 'Recently deleted from this PC' }}</h3>
        <NuxtLink to="/cloud-bin"><ActionIcon name="cloud" /> Cloud Bin <ActionIcon name="next" /></NuxtLink>
      </div>
      <p>R2 copies are scheduled for deletion after 3 days. Keeping a copy cancels cloud deletion. Local files stay deleted.</p>
    </header>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="error?.statusCode === 401" class="notice"><NuxtLink :to="{ path: '/login', query: { returnTo: '/cloud-bin' } }">Unlock Cloud Bin</NuxtLink> to view your R2 copies.</p>
    <p v-else-if="error" class="notice">Couldn't load recently deleted items. <button type="button" :disabled="busy" @click="refresh()">Retry</button></p>
    <p v-else-if="!data || data.offset !== offset" aria-busy="true">Checking pending cloud deletions…</p>
    <template v-else>
      <p v-if="data.unavailable">{{ cloudUnavailable(data.unavailable) }}</p>
      <p v-if="!data.total && !data.unavailable">Nothing is waiting to be deleted from Cloudflare R2.</p>
      <template v-if="data.total">
        <p v-if="earliest !== null" class="notice">Earliest scheduled time: <time :datetime="new Date(earliest).toISOString()">{{ date(earliest) }}</time></p>
        <ul class="items">
          <li v-for="item in entries" :key="item.id">
            <div class="item">
              <div><strong>{{ item.label }}</strong><small>Scheduled <time :datetime="new Date(item.deleteAt).toISOString()">{{ date(item.deleteAt) }}</time></small></div>
              <div class="item-actions" v-if="confirmId !== item.id">
                <NuxtLink v-if="item.canOpen" :to="{ path: '/cloud-bin/read',query:{id:item.id,from:'backup'} }">Read</NuxtLink>
                <a v-if="item.canOpen" :href="'/api/settings/cloud/r2-recently-deleted/file?id=' + encodeURIComponent(item.id)" target="_blank" rel="noopener">Open</a>
                <button v-if="item.canKeep" type="button" :disabled="busy" @click="ask(item, 'keep')">Keep R2 copy</button>
                <button v-if="item.canPurge" class="destructive" type="button" :disabled="busy" @click="ask(item, 'purge')">Delete now</button>
              </div>
            </div>
            <p v-if="item.issue">The last cloud deletion attempt failed.</p>
            <p v-else-if="!item.canKeep && !item.canPurge && !item.canOpen">No actions are available for this copy.</p>
            <div v-if="confirmId === item.id" class="confirm">
              <p v-if="action === 'purge'">Permanently delete this copy from R2 now, without waiting for the grace period? You won't be able to open it from Cloud Bin after deletion.</p>
              <p v-else>Cancel cloud deletion for this item? The local file will stay deleted.</p>
              <button type="button" :disabled="busy" @click="confirmId = ''">Back</button>
              <button type="button" :disabled="busy" :class="{ destructive: action === 'purge' }" @click="submit(item)">{{ action === 'purge' ? 'Confirm delete' : 'Confirm keep' }}</button>
            </div>
          </li>
        </ul>
        <nav v-if="data.total > pageSize || offset > 0" aria-label="Recently deleted pages">
          <button type="button" :disabled="busy || !offset" @click="changePage(Math.max(0, offset - pageSize))">Previous</button>
          <span v-if="entries.length">{{ offset + 1 }}–{{ offset + entries.length }} of {{ data.total }}</span>
          <button type="button" :disabled="busy || (offset + pageSize >= data.total)" @click="changePage(offset + pageSize)">Next</button>
        </nav>
      </template>
    </template>
  </section>
</template>

<style scoped>
.recently-deleted { margin-block:22px 4px; border-top:1px solid var(--line); padding-block:16px 2px; }
.bin-heading { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:0 10px; }
.bin-heading a, .notice a { display:inline-flex; align-items:center; gap:5px; min-height:44px; color:var(--accent); font-size:.85rem; font-weight:600; }
header h3 { font-size:.94rem; font-weight:650; }
p, small, nav span { font-size:.79rem; color:var(--muted); line-height:1.45; }
p { margin:5px 0 0; }
.items { list-style:none; padding:0; margin:8px 0 0; }
.items li { padding:8px 0; border-bottom:1px solid var(--line); overflow-wrap:anywhere; }
.item, nav { display:flex; align-items:center; justify-content:space-between; gap:10px; }
.item { align-items:flex-start; flex-wrap:wrap; }
.item-actions { display:flex; flex-wrap:wrap; gap:0 14px; }
.item strong { font-size:.84rem; color:var(--text); }
.item small { display:block; }
button, .item-actions a { display:inline-flex; align-items:center; color:var(--accent); font-size:.8rem; font-weight:600; min-height:44px; flex:none; }
.destructive { color:#ffc1ab; }
button:disabled { opacity:.55; }
.confirm { margin-top:8px; padding:4px 9px; border:1px solid var(--line); border-radius:8px; }
.confirm button + button { margin-left:14px; }
nav { margin-top:4px; }
</style>
