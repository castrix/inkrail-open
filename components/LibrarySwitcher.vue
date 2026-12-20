<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { ofetch } from 'ofetch'
import { cloudCount } from '~/shared/utils/cloud-bin'

type Library = {
  id: string
  name: string
  isPrivate: boolean
  isDefault: boolean
  _count: { novels: number }
  visibleCount?: number
}
type Recycled = {
  id: string
  name: string
  deletedAt: string
  count: number
  isPrivate: boolean
  unavailable?: boolean
}
type Panel = 'shelves' | 'rename' | 'delete' | 'bin'
const props = defineProps<{
  libraries?: Library[] | null
  activeId: string
  allCount?: number
  failed: boolean
  reload: (switchTo?: string, rename?: { id: string, name: string }) => Promise<void>
}>()
const emit = defineEmits<{ close: [], select: [id: string], retry: [] }>()
const titles = { shelves: 'Switch library', rename: 'Rename library', delete: 'Delete library', bin: 'Recycle Bin' }
const panel = ref<Panel>('shelves')
const query = ref('')
const matches = computed(() => (props.libraries || []).filter(shelf =>
  shelf.name.toLowerCase().includes(query.value.trim().toLowerCase())
))
const editing = ref<Library>()
const destinations = computed(() => (props.libraries || []).filter(shelf => shelf.id !== editing.value?.id))
const draft = ref('')
const choice = ref<'move' | 'recycle'>('move')
const destinationId = ref('')
const destination = computed(() => destinations.value.find(shelf => shelf.id === destinationId.value))
const busy = ref('')
const error = ref('')
const message = ref('')
const undoId = ref('')
let undoSelection: string | undefined
const bin = ref<Recycled[] | null>(null)
const loading = ref(true)
const binMotion = ref<'' | 'drop' | 'lift'>('')
const binCount = computed(() => bin.value?.filter(item => !item.unavailable).length ?? null)
const binSummary = computed(() => {
  const count = binCount.value
  if (count === null) return loading.value ? 'Counting deleted libraries' : 'Count unavailable'
  return count.toLocaleString() + (count === 1 ? ' library available to restore' : ' libraries available to restore')
})
const input = ref<HTMLInputElement>()
const backButton = ref<HTMLButtonElement>()
let opener: HTMLElement | null = null
let loadId = 0

const titleCount = (count: number) => count.toLocaleString() + (count === 1 ? ' title' : ' titles')
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const canRename = computed(() => draft.value.trim() && draft.value.trim() !== editing.value?.name)
const scene = computed(() => panel.value === 'delete' ? choice.value : panel.value)
const subtitle = computed(() => {
  if (panel.value === 'bin') return 'Windows · Host PC'
  if (panel.value === 'shelves') {
    if (!props.libraries) return ''
    const count = props.libraries.length
    const hidden = props.libraries.filter(shelf => shelf.isPrivate).length
    return count + (count === 1 ? ' library' : ' libraries') + (hidden ? ' · ' + hidden + ' private' : '')
  }
  return editing.value ? titleCount(editing.value._count.novels) + (editing.value.isPrivate ? ' · Private' : '') : ''
})

function clearNotice() {
  message.value = ''
  error.value = ''
  undoId.value = ''
  undoSelection = undefined
}

function back() {
  if (busy.value) return
  clearNotice()
  panel.value = 'shelves'
  editing.value = undefined
  nextTick(() => {
    if (opener?.isConnected) opener.focus({ preventScroll: true })
    opener = null
  })
}

function edit(shelf: Library, next: 'rename' | 'delete', event: MouseEvent) {
  if (busy.value) return
  clearNotice()
  opener = event.currentTarget as HTMLElement
  editing.value = shelf
  binMotion.value = ''
  if (next === 'delete' && !shelf._count.novels) return void remove()
  panel.value = next
  if (next === 'rename') {
    draft.value = shelf.name
    nextTick(() => { input.value?.focus(); input.value?.select() })
  } else {
    destinationId.value = ''
    choice.value = destinations.value.length ? 'move' : 'recycle'
    nextTick(() => backButton.value?.focus({ preventScroll: true }))
  }
}

async function change(operation: string, action: () => Promise<void>, fallback: string) {
  if (busy.value) return
  busy.value = operation
  error.value = ''
  if (!undoId.value) message.value = ''
  try { await action() }
  catch (cause: any) {
    const status = cause?.response?.status
    if (status === 404 || status === 410 || (operation.startsWith('delete:') && status === 409)) {
      await props.reload()
      if (panel.value === 'bin') await loadBin()
      else panel.value = 'shelves'
      undoId.value = ''
    }
    error.value = cause?.data?.statusMessage || fallback
  } finally { busy.value = '' }
}

async function rename() {
  const shelf = editing.value
  if (!shelf || !canRename.value) return
  await change('rename', async () => {
    const { name } = await ofetch<{ name: string }>('/api/libraries/' + shelf.id, { method: 'PATCH', body: { name: draft.value.trim() } })
    await props.reload(undefined, { id: shelf.id, name })
    if (!name.toLowerCase().includes(query.value.trim().toLowerCase())) query.value = ''
    panel.value = 'shelves'
    message.value = 'Renamed to “' + name + '”'
    nextTick(() => opener?.focus({ preventScroll: true }))
  }, 'Could not rename this library.')
}

async function remove() {
  const shelf = editing.value
  if (!shelf) return
  const count = shelf._count.novels
  const action = count ? choice.value : 'empty'
  const target = action === 'move' ? destination.value : undefined
  if (action === 'move' && !target) return
  await change('delete:' + shelf.id, async () => {
    const result = await ofetch<{ recoveryId?: string }>('/api/libraries/' + shelf.id, {
      method: 'DELETE', body: {
        action, expectedName: shelf.name, expectedPrivate: !!shelf.isPrivate, expectedCount: count,
        ...(target && { destinationId: target.id, destinationPrivate: !!target.isPrivate })
      }
    })
    const selected = props.activeId === shelf.id
    undoSelection = selected && result.recoveryId ? shelf.id : undefined
    await Promise.all([
      props.reload(selected ? target?.id || 'all' : undefined),
      result.recoveryId ? loadBin() : undefined
    ])
    binMotion.value = result.recoveryId ? 'drop' : ''
    panel.value = 'shelves'
    undoId.value = result.recoveryId || ''
    message.value = target ? 'Titles moved to “' + target.name + '”' : 'Deleted “' + shelf.name + '”'
    editing.value = undefined
  }, 'Could not delete this library.')
}

// The count and the list come from the same verified host files. A stale response
// must never undo a more recent local restore or resurrect a purged Windows item.
async function loadBin() {
  const request = ++loadId
  loading.value = true
  if (panel.value === 'bin') error.value = ''
  try {
    const records = await ofetch<Recycled[]>('/api/libraries/recycle-bin', { cache: 'no-store' })
    if (request !== loadId) return
    if (!Array.isArray(records)) throw new Error('Invalid library response')
    const previous = bin.value
    bin.value = records
    if (!busy.value && previous && (previous.length !== records.length || previous.some((item, i) => item.id !== records[i].id))) {
      binMotion.value = records.length > previous.length ? 'drop' : 'lift'
      if (undoId.value && !records.some(item => item.id === undoId.value)) clearNotice()
      void props.reload()
    }
  } catch {
    if (request !== loadId) return
    bin.value = null
    if (panel.value === 'bin') error.value = 'Could not open the Recycle Bin.'
  } finally { if (request === loadId) loading.value = false }
}

onMounted(() => void loadBin())
useVisiblePolling(() => {
  if (!busy.value && !loading.value && (panel.value === 'shelves' || panel.value === 'bin')) return loadBin()
}, 30000)

function openBin(event: MouseEvent) {
  opener = event.currentTarget as HTMLElement
  clearNotice()
  binMotion.value = ''
  panel.value = 'bin'
  nextTick(() => backButton.value?.focus({ preventScroll: true }))
  if (!loading.value) void loadBin()
}

async function restore(id: string) {
  await change('restore:' + id, async () => {
    const result = await ofetch<{ name: string, restored: number, skipped: number }>('/api/libraries/recycle-bin/' + id + '/restore', { method: 'POST' })
    await props.reload(undoSelection)
    undoSelection = undefined
    loadId++
    loading.value = false
    bin.value = bin.value?.filter(item => item.id !== id) || null
    binMotion.value = 'lift'
    if (!bin.value) void loadBin()
    undoId.value = ''
    query.value = ''
    message.value = 'Restored “' + result.name + '” · ' + titleCount(result.restored) +
      (result.skipped ? ' · ' + result.skipped + ' unavailable' : '')
    if (!bin.value?.length) panel.value = 'shelves'
  }, 'Could not restore this library.')
}
const route = useRoute()
const navigation = useCloudBinNavigation()
const { data: cloud, error: cloudError, status: cloudStatus, refresh: countCloud } = useFetch('/api/settings/cloud/r2-recently-deleted/catalog', {
  server: false, query: { limit: 0 }, key: 'cloud-bin-index-count', dedupe: 'defer', retry: 0
})
const cloudCountValue = computed(() => !cloudError.value && typeof cloud.value?.total === 'number' ? cloud.value.total : null)
const cloudLocked = computed(() => cloudError.value?.statusCode === 401)
const cloudSummary = computed(() => {
  if (cloudLocked.value) return 'Unlock with owner password'
  if (cloudError.value?.statusCode === 412) return 'Set up Cloudflare R2'
  if (cloudCountValue.value !== null) return cloudCount(cloudCountValue.value, 'title') + ' in Cloud Bin'
  return cloudStatus.value === 'pending' ? 'Counting Cloud Bin titles' : 'Count unavailable'
})
useVisiblePolling(() => {
  if (panel.value === 'shelves' && !busy.value && cloudStatus.value !== 'pending') return countCloud()
}, 30000)
function openCloud() {
  if (route.path === '/library') navigation.value.library = route.fullPath
  navigation.value.catalogScroll = 0
  emit('close')
}
</script>

<template>
  <AppDialog class="library-switcher" :title="titles[panel]" :aria-busy="!!busy" @close="!busy && emit('close')">
    <template #title>
      <button v-if="panel !== 'shelves'" ref="backButton" class="shelf-tool back" aria-label="Back to libraries" :disabled="!!busy" @click="back">
        <ActionIcon name="back" />
      </button>
      <span class="heading-copy">{{ titles[panel] }}<small>{{ subtitle }}</small></span>
      <ShelfIllustration v-if="panel !== 'bin' || bin?.length !== 0" :key="scene" :scene="scene" />
    </template>

    <div v-show="panel === 'shelves'" class="switch-content">
      <label class="search-box">
        <ActionIcon name="search" />
        <input v-model="query" type="search" class="field" placeholder="Find a library" aria-label="Find a library" />
      </label>
      <div class="picker-list">
        <div v-if="!query.trim()" class="shelf-row all-shelves" :class="{ current: activeId === 'all' }">
          <button class="pick-shelf" :aria-pressed="activeId === 'all'" :disabled="!!busy" @click="emit('select', 'all')">
            <i><ActionIcon name="library" /></i>
            <b>All</b><span>{{ allCount ?? '…' }}</span>
            <ActionIcon v-if="activeId === 'all'" class="current-mark" name="check" />
          </button>
        </div>
        <p v-if="failed && !libraries" role="alert" class="switch-state">Could not load libraries. <button class="bin-link" @click="emit('retry')">Retry</button></p>
        <LoadingSkeleton v-else-if="!libraries" variant="settings" label="Loading libraries" />
        <div v-for="shelf in matches" :key="shelf.id" class="shelf-row" :class="{ current: activeId === shelf.id }">
          <button class="pick-shelf" :aria-pressed="activeId === shelf.id" :disabled="!!busy" @click="emit('select', shelf.id)">
            <i :class="{ private: shelf.isPrivate }">
              <ActionIcon :name="shelf.isPrivate ? 'lock' : 'book'" />
              <span v-if="shelf.isPrivate" class="sr-only">Private</span>
            </i>
            <b :title="shelf.name">{{ shelf.name }}</b>
            <span>{{ (shelf.visibleCount ?? shelf._count.novels).toLocaleString() }}</span>
          </button>
          <button class="shelf-tool pencil" :aria-label="'Rename library ' + shelf.name" title="Rename library" :disabled="!!busy" @click="edit(shelf, 'rename', $event)">
            <ActionIcon name="rename" hint />
          </button>
          <button class="shelf-tool trash" :aria-label="'Delete library ' + shelf.name" title="Delete library" :disabled="!!busy" @click="edit(shelf, 'delete', $event)">
            <span v-if="busy === 'delete:' + shelf.id" class="shelf-spinner" />
            <ActionIcon v-else name="trash" hint />
          </button>
        </div>
        <p v-if="libraries && query.trim() && !matches.length" role="status" class="switch-state">No matching libraries</p>
      </div>
    </div>

    <form v-if="panel === 'rename' && editing" class="shelf-editor" @submit.prevent="rename">
      <label for="rename-shelf">Library name</label>
      <input id="rename-shelf" ref="input" v-model="draft" class="field" maxlength="60" required autocomplete="off" enterkeyhint="done" :disabled="!!busy" @input="error = ''" />
      <div class="form-buttons">
        <button class="btn btn-quiet" type="button" :disabled="!!busy" @click="back">Cancel</button>
        <button class="btn btn-primary" :disabled="!canRename || !!busy">
          <span v-if="busy" class="shelf-spinner" /><ActionIcon v-else name="check" /> {{ busy ? 'Saving…' : 'Save name' }}
        </button>
      </div>
    </form>

    <form v-if="panel === 'delete' && editing" class="shelf-editor" @submit.prevent="remove">
      <h3>{{ editing.name }}</h3>
      <p v-if="editing.visibleCount != null && editing.visibleCount < editing._count.novels" class="visibility-warning">
        This includes {{ titleCount(editing._count.novels - editing.visibleCount) }} hidden by your display settings.
      </p>
      <fieldset :disabled="!!busy">
        <legend>What should happen to {{ editing._count.novels === 1 ? 'this title' : 'these titles' }}?</legend>
        <div v-if="destinations.length" class="shelf-option transfer" :class="{ selected: choice === 'move' }">
          <label>
            <ShelfChoiceArt kind="move" :active="choice === 'move'" />
            <span>Move to another library</span>
            <input v-model="choice" type="radio" value="move" name="delete-action" />
          </label>
          <div v-if="choice === 'move'" class="option-details">
            <select v-model="destinationId" class="field" aria-label="Destination library" required>
              <option disabled value="">Choose a library</option>
              <option v-for="shelf in destinations" :key="shelf.id" :value="shelf.id">{{ shelf.name }}{{ shelf.isPrivate ? ' · Private' : '' }}</option>
            </select>
            <p v-if="editing.isPrivate && destination && !destination.isPrivate" class="visibility-warning" role="status">Moving to a public library may make these titles visible in All.</p>
          </div>
        </div>
        <div class="shelf-option complete" :class="{ selected: choice === 'recycle' }">
          <label>
            <ShelfChoiceArt kind="delete" :active="choice === 'recycle'" />
            <span>Delete library and listings</span>
            <input v-model="choice" type="radio" value="recycle" name="delete-action" :aria-describedby="choice === 'recycle' ? 'restore-note' : undefined" />
          </label>
          <p v-if="choice === 'recycle'" id="restore-note" class="recovery-note">
            <ActionIcon name="restore" /><span>You can restore this library and its listings from the Recycle Bin.</span>
          </p>
        </div>
      </fieldset>
      <div class="form-buttons">
        <button type="button" class="btn btn-quiet" :disabled="!!busy" @click="back">Cancel</button>
        <button class="btn" :class="choice === 'move' ? 'move-confirm' : 'delete-confirm'" :disabled="!!busy || (choice === 'move' && !destination)">
          <span v-if="busy" class="shelf-spinner" /><ActionIcon v-else :name="choice === 'move' ? 'library' : 'trash'" />
          {{ choice === 'move' ? (busy ? 'Moving…' : 'Move & delete') : (busy ? 'Recycling…' : 'Delete library') }}
        </button>
      </div>
    </form>

    <div v-if="panel === 'bin'" class="bin-content">
      <div v-if="loading && !bin" class="bin-rows" role="status" aria-label="Loading deleted libraries">
        <div v-for="n in 3" :key="n" class="bin-row ghost"><i /><div><b /><small /></div><i /></div>
      </div>
      <div v-else-if="bin?.length" class="bin-rows">
        <div v-for="item in bin" :key="item.id" class="bin-row">
          <i :class="{ private: item.isPrivate }"><ActionIcon :name="item.isPrivate ? 'lock' : 'book'" /></i>
          <div>
            <b>{{ item.unavailable ? 'Recovery file unavailable' : item.name }}</b>
            <small>{{ item.unavailable ? '' : titleCount(item.count) + ' · ' }}{{ date.format(new Date(item.deletedAt)) }}</small>
          </div>
          <button v-if="!item.unavailable" class="shelf-tool restore" :aria-label="'Restore library ' + item.name" title="Restore library" :disabled="!!busy" @click="restore(item.id)">
            <span v-if="busy === 'restore:' + item.id" class="shelf-spinner" />
            <ActionIcon v-else name="restore" hint />
          </button>
        </div>
      </div>
      <div v-else-if="bin" class="empty-bin">
        <ShelfIllustration scene="bin" />
        <h3>No deleted libraries</h3>
        <p>Libraries deleted with their listings appear here until you restore them or empty the bin on this PC.</p>
      </div>
      <button v-else-if="error" class="btn btn-quiet" @click="loadBin"><ActionIcon name="retry" /> Try again</button>
      <p v-if="bin?.length" class="recovery-note">
        <ActionIcon name="info" /><span>Emptying the Windows Recycle Bin permanently removes these backups.</span>
      </p>
    </div>

    <p v-if="error" role="alert" class="switch-notice failed">{{ error }}</p>
    <div v-else-if="message" role="status" class="switch-notice">
      <ActionIcon name="check" /><span>{{ message }}</span>
      <button v-if="undoId" :disabled="!!busy" @click="restore(undoId)">{{ busy ? 'Restoring…' : 'Undo' }}</button>
    </div>
    <button v-if="panel === 'shelves'" class="bin-link" aria-label="Recycle Bin" aria-describedby="bin-total" :disabled="!!busy" @click="openBin">
      <ShelfBinArt :key="binCount ?? 'pending'" :motion="binMotion" :filled="!!binCount" />
      <span class="bin-label">Recycle Bin<small>Libraries on this PC</small></span>
      <span id="bin-total" class="sr-only" role="status">{{ binSummary }}</span>
      <span class="bin-count" :class="{ populated: !!binCount, counting: binCount === null && loading }" aria-hidden="true">
        <span :key="binCount ?? 'pending'">{{ binCount?.toLocaleString() ?? (loading ? '' : '–') }}</span>
      </span>
      <ActionIcon name="next" />
    </button>
    <NuxtLink v-if="panel === 'shelves'" class="bin-link cloud-bin-link" to="/cloud-bin" no-prefetch
      aria-label="Cloud Bin" aria-describedby="cloud-total" :aria-disabled="busy ? 'true' : undefined"
      @click.capture="busy ? $event.preventDefault() : openCloud()">
      <ShelfBinArt cloud :filled="!!cloudCountValue" />
      <span class="bin-label">Cloud Bin<small>{{ cloudError ? cloudSummary : 'R2 copies · 3 days' }}</small></span>
      <span id="cloud-total" class="sr-only" role="status">{{ cloudSummary }}</span>
      <span class="bin-count cloud-bin-count" :class="{ populated: !!cloudCountValue, counting: cloudCountValue === null && cloudStatus === 'pending' }" aria-hidden="true">
        <ActionIcon v-if="cloudLocked" name="lock" />
        <span v-else :key="cloudCountValue ?? 'pending'">{{ cloudCountValue?.toLocaleString() ?? (cloudStatus === 'pending' ? '' : '–') }}</span>
      </span>
      <ActionIcon name="next" />
    </NuxtLink>
  </AppDialog>
</template>

<style scoped>
.library-switcher.app-dialog {
  --rose:#ff9e9a;
  --mint:#9cddcc;
  --ease:cubic-bezier(.23,1,.32,1);
  width:min(29rem,100%);
  overflow:hidden;
  background:var(--panel);
}
.library-switcher.app-dialog :deep(section) {
  display:flex;
  flex-direction:column;
  max-height:min(82dvh,48rem);
  padding:8px 18px 14px;
  overflow:auto;
  overscroll-behavior:contain;
}
.library-switcher.app-dialog :deep(.dialog-heading) {
  position:static;
  flex:none;
  align-items:center;
  gap:4px;
  margin:0 0 9px;
  padding:0;
  border:none;
}
.library-switcher.app-dialog :deep(.dialog-heading h2) {
  display:flex;
  flex:1;
  min-width:0;
  align-items:center;
  font-size:1.62rem;
  gap:4px;
}
.library-switcher.app-dialog :deep(.dialog-heading .btn) {
  flex:none;
  width:44px;
  height:44px;
  margin-right:-6px;
  color:var(--muted);
  background:radial-gradient(circle,var(--panel-soft) 51%,transparent 53%);
  border:none;
  font-size:1.18rem;
}
.heading-copy { flex:1; min-width:0; }
.heading-copy small { display:block; min-height:1rem; margin-top:4px; font:500 .76rem/1.35 system-ui,sans-serif; letter-spacing:0; color:var(--muted); }
.shelf-art { width:115px; height:70px; pointer-events:none; }
.switch-content, .bin-content { display:flex; flex-direction:column; min-height:104px; }
.library-switcher .search-box { flex:none; margin:0 0 9px; }
.library-switcher.app-dialog .search-box .field { margin:0; background:var(--bg); }
.picker-list, .bin-rows { overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin; margin:0 -6px; padding:0 1px; }
.shelf-row { position:relative; display:flex; align-items:center; border-radius:13px; min-height:55px; }
.shelf-row + .shelf-row::before, .bin-row + .bin-row::before {
  content:''; position:absolute; inset:0 8px auto 52px; height:1px; background:var(--line);
}
.shelf-row.current { background:#87ddc41a; color:var(--mint); box-shadow:inset 0 0 0 1px #9cddcc54; }
.shelf-row.current::before, .shelf-row.current + .shelf-row::before { opacity:0; }
.library-switcher .shelf-row .pick-shelf {
  display:flex; flex:1; align-items:center; gap:11px; width:auto; min-width:0; min-height:54px;
  padding:6px 10px 6px 8px; background:transparent; color:inherit; font-size:.93rem; line-height:1.25;
}
.pick-shelf i, .bin-row i {
  display:grid; flex:none; place-items:center; width:32px; height:32px; color:#b9d8e2; font-size:18px;
  background:#7fbbd31a; border-radius:10px; font-style:normal;
}
.pick-shelf i.private, .bin-row i.private { color:#c7b7f1; background:#af8ef81c; }
.all-shelves .pick-shelf i { background:var(--accent-soft); color:var(--accent); }
.current .pick-shelf i { background:#9cddcc21; color:var(--mint); }
.shelf-row b { font-weight:550; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.library-switcher .shelf-row .pick-shelf > span { color:var(--muted); font-size:.79rem; margin-left:auto; font-variant-numeric:tabular-nums; }
.library-switcher .shelf-row.current .pick-shelf > span { color:var(--mint); }
.library-switcher .all-shelves .pick-shelf { position:relative; padding-right:98px; }
.current-mark { position:absolute; right:12px; font-size:19px; }
.library-switcher .shelf-tool {
  display:inline-grid; flex:0 0 44px; place-items:center; width:44px; min-height:44px; padding:0;
  border-radius:13px; color:#cec9dc; background:transparent; font-size:19px;
}
.library-switcher .shelf-tool.back { font-size:22px; margin-left:-12px; margin-right:-4px; color:var(--accent); }
.library-switcher .shelf-tool.trash { color:var(--rose); }
.library-switcher .shelf-tool.restore { color:var(--mint); font-size:22px; }
.library-switcher .bin-link {
  display:flex; align-items:center; flex:none; min-height:56px; gap:9px; padding:5px 5px 0 0; border-top:1px solid var(--line);
  color:var(--mint); font-size:.94rem; font-weight:580; margin-top:8px;
}
.bin-link .bin-art { margin-left:-4px; }
.bin-label { text-align:left; line-height:1.25; }
.bin-label small { display:block; margin-top:2px; font-size:.75rem; font-weight:450; color:var(--muted); }
.library-switcher .cloud-bin-link { margin-top:5px; text-decoration:none; color:#aedbfc; }
.cloud-bin-link[aria-disabled=true] { opacity:.55; pointer-events:none; }
.bin-link > svg:last-child { color:var(--muted); font-size:17px; }
.bin-link:focus-visible { outline-offset:-2px; border-radius:8px; }
.bin-count {
  display:grid; place-items:center; margin-left:auto; min-width:32px; height:25px; padding:0 9px;
  border-radius:10px; font-size:.82rem; line-height:1; font-weight:650; font-variant-numeric:tabular-nums;
  color:var(--muted); background:var(--panel-soft); box-shadow:inset 0 0 0 1px var(--line);
}
.bin-count.populated { color:var(--mint); background:#9cddcc1c; box-shadow:inset 0 0 0 1px #9cddcc40; }
.switch-state { padding:24px 12px; font-size:.9rem; color:var(--muted); text-align:center; }
.shelf-editor { flex:none; font-size:.92rem; padding:4px 0; }
.shelf-editor > label, .shelf-editor legend { display:block; margin-bottom:8px; font-size:.875rem; color:var(--muted); }
.library-switcher.app-dialog .shelf-editor .field { margin:0; min-height:46px; background-color:var(--bg); }
.shelf-editor h3, .empty-bin h3 { font-size:1.04rem; font-weight:630; line-height:1.35; overflow-wrap:anywhere; margin-bottom:5px; }
.shelf-editor fieldset { min-width:0; margin-top:8px; }
.shelf-option {
  --choice:var(--mint);
  background:var(--panel-soft); border:1px solid var(--line); border-radius:15px;
}
.shelf-option.complete { --choice:var(--rose); margin-top:10px; }
.shelf-option.selected {
  border-color:color-mix(in srgb, var(--choice) 65%, transparent);
  background:color-mix(in srgb, var(--choice) 10%, var(--panel));
}
.shelf-option.selected label { color:var(--choice); }
.shelf-option label { display:flex; align-items:center; gap:11px; min-height:56px; padding:7px 14px 7px 12px; cursor:pointer; font-weight:590; line-height:1.3; }
.shelf-option input {
  appearance:none; flex:none; margin-left:auto; width:19px; height:19px; border:2px solid #8e8c9d;
  background:var(--bg); border-radius:50%; cursor:pointer;
}
.shelf-option input:checked { background:var(--choice); border-color:var(--choice); box-shadow:inset 0 0 0 3px var(--panel); }
.shelf-option input:focus-visible { outline-color:var(--choice); }
.shelf-option .option-details { margin:0 12px 12px; }
.library-switcher.app-dialog .shelf-option select.field { border-color:#9cddcc54; }
.visibility-warning { margin:8px 1px 0; color:#ffd2a6; font-size:.82rem; line-height:1.4; }
.recovery-note { display:flex; flex:none; align-items:flex-start; gap:9px; margin-top:15px; color:var(--muted); font-size:.81rem; line-height:1.45; }
.recovery-note svg { margin-top:2px; font-size:17px; color:var(--mint); }
.shelf-option .recovery-note { min-height:46px; margin:0 14px 12px; padding:1px 0; color:#ebd2d5; align-items:center; font-size:.86rem; }
.shelf-option .recovery-note svg { font-size:19px; color:var(--rose); margin:0 5px; }
.move-confirm { color:#102c26; background:var(--mint); border-color:transparent; }
.form-buttons { display:flex; gap:10px; margin-top:19px; }
.form-buttons .btn { flex:1; min-height:46px; font-size:.91rem; border-radius:13px; }
.form-buttons .btn + .btn { flex:1.55; }
.form-buttons svg { font-size:18px; }
.delete-confirm { color:#32161c; background:var(--rose); border-color:transparent; }
.bin-content { min-height:240px; }
.bin-rows { min-height:140px; }
.bin-row { display:flex; position:relative; align-items:center; gap:12px; min-height:72px; padding:11px 0 11px 8px; }
.bin-row > div { flex:1; min-width:0; overflow-wrap:anywhere; }
.bin-row b, .bin-row small { display:block; line-height:1.35; }
.bin-row b { font-size:.96rem; font-weight:560; }
.bin-row small { color:var(--muted); font-size:.79rem; margin-top:3px; }
.ghost :is(b,small,i) { background:var(--panel-soft); border-radius:7px; }
.ghost b { width:53%; height:16px; }
.ghost small { width:76%; height:12px; margin-top:7px; }
.ghost i:last-child { margin-right:6px; border-radius:50%; }
.empty-bin { margin:auto; padding:10px 12px 26px; text-align:center; }
.empty-bin .shelf-art { margin:0 auto 14px; width:154px; height:auto; }
.empty-bin p { margin:6px auto 0; max-width:17rem; color:var(--muted); font-size:.87rem; }
.switch-notice { display:flex; flex:none; align-items:center; gap:8px; min-height:44px; background:#84d4be12; border-radius:12px; color:var(--mint); font-size:.85rem; margin-top:9px; padding:8px 12px; overflow-wrap:anywhere; }
.switch-notice.failed { background:#ff9e9a14; color:var(--rose); }
.switch-notice > svg { font-size:17px; }
.switch-notice button { flex:none; padding:0 10px; margin:-8px -6px -8px auto; min-height:44px; text-decoration:underline; text-underline-offset:3px; font-weight:620; }
.shelf-spinner { display:inline-block; width:16px; height:16px; border-radius:50%; border:2px solid currentColor; border-right-color:transparent; }
.library-switcher button:focus-visible { outline-offset:-3px; }
.library-switcher.app-dialog :deep(.dialog-heading .btn:focus-visible) { outline:1.5px solid var(--accent); outline-offset:-6px; border-radius:50%; }
.library-switcher.app-dialog .field:focus-visible { outline:2px solid #ffab8988; outline-offset:1px; box-shadow:none; }
.library-switcher.app-dialog .bin-content .recovery-note { margin-top:auto; padding-top:12px; }
.library-switcher .switch-content .shelf-spinner { margin:auto; }
@media (prefers-reduced-motion:reduce) {
  .library-switcher .shelf-tool:disabled { opacity:.72; }
}
@media (max-width:639px) {
  .library-switcher.app-dialog { width:100%; }
  .library-switcher.app-dialog :deep(section) { max-height:calc(var(--available,100dvh) - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px) - 36px); padding:6px 16px 10px; }
  .library-switcher.app-dialog :deep(.dialog-heading h2) { font-size:1.45rem; }
  .shelf-art { width:102px; height:62px; }
  .shelf-row { min-height:52px; }
  .library-switcher .shelf-row .pick-shelf { min-height:52px; }
}
@media (max-width:370px), (max-height:530px) {
  .shelf-art { width:72px; height:50px; }
  .library-switcher.app-dialog :deep(.dialog-heading h2) { font-size:1.24rem; }
  .library-switcher.app-dialog :deep(section) { padding-inline:12px; }
  .library-switcher .shelf-row .pick-shelf { gap:7px; font-size:.86rem; }
  .shelf-option label { font-size:.87rem; gap:8px; padding-inline:10px; }
  .form-buttons .btn { font-size:.83rem; }
}
@media (hover:hover) and (pointer:fine) {
  .library-switcher .shelf-tool:hover, .library-switcher .shelf-row .pick-shelf:hover { background:#ffffff0a; }
  .library-switcher .pencil:hover svg { transform:rotate(-11deg) translateY(-1px); }
  .library-switcher .trash:hover svg { transform:rotate(8deg); }
  .library-switcher .restore:hover svg { transform:rotate(-24deg); }
}
@media (prefers-reduced-motion:no-preference) {
  .library-switcher button, .shelf-tool svg { transition:transform .17s var(--ease),opacity .17s var(--ease); }
  .library-switcher button:active:not(:disabled) { transform:scale(.97); }
  .library-switcher .shelf-tool:active svg { transform:scale(.85); }
  .shelf-editor, .bin-content, .switch-notice { animation:shelf-in .2s var(--ease); }
  .shelf-spinner { animation:shelf-spin .7s linear infinite; }
  .ghost, .bin-count.counting { animation:ghost-fade .9s ease-in-out infinite alternate; }
  .bin-count:not(.counting) span { animation:bin-tally .36s var(--ease); }
}
@keyframes bin-tally { from { opacity:.35; transform:translateY(4px) scale(.86); } 55% { transform:translateY(-1px) scale(1.12); } }
@keyframes shelf-in { from { opacity:.25; transform:translateY(5px); } }
@keyframes shelf-spin { to { transform:rotate(1turn); } }
@keyframes ghost-fade { to { opacity:.52; } }
.cloud-bin-count.populated { color:#b8e3ff; background:#87bcff1c; box-shadow:inset 0 0 0 1px #8bbfff40; }
.cloud-bin-count svg { font-size:15px; }
@media (hover:hover) and (pointer:fine) {
  .library-switcher .bin-link:hover { background:#ffffff06; }
  .bin-link:hover > svg:last-child { color:inherit; }
}
@media (prefers-reduced-motion:no-preference) {
  .cloud-bin-link { transition:transform .16s var(--ease); }
  .cloud-bin-link:active { transform:scale(.98); }
}
</style>
