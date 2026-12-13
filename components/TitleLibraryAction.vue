<script setup lang="ts">
type Shelf = { id: string; name: string; isPrivate?: boolean }
const props = defineProps<{
  site: string; bookId: string; localId?: string; current?: Shelf; remembered?: Shelf
  loading?: boolean; disabled?: boolean
}>()
const emit = defineEmits<{ changed: [message: string]; busy: [value: boolean] }>()
const cache = useState('library-pages-v2', () => ({}))
const dialog = ref<'choose' | 'create' | 'remove' | null>(null)
const name = ref(''), privateShelf = ref(false), issue = ref('')
const choices = ref<Shelf[]>([]), fetching = ref(false), saving = ref(false)
const quick = computed(() => !props.current && props.remembered)
const title = computed(() => props.current?.name || props.remembered?.name || 'Add to library')
const locked = computed(() => saving.value || props.disabled)
let request = 0
async function open() {
  dialog.value = 'choose'
  name.value = ''
  privateShelf.value = false
  issue.value = ''
  fetching.value = true
  const run = ++request
  try {
    const data = await $fetch<Shelf[]>('/api/libraries')
    if (request === run) choices.value = data
  } catch { if (request === run) issue.value = 'Could not load libraries.' }
  finally { if (request === run) fetching.value = false }
}
function close() {
  if (!saving.value) { request++; fetching.value = false; dialog.value = null; issue.value = '' }
}
async function change(event: MouseEvent | SubmitEvent, action: 'create' | 'choose' | 'remove', selected?: Shelf) {
  if (locked.value || fetching.value) return
  if (action === 'choose' && !selected) return
  if (action === 'remove' && (!props.localId || !props.current || dialog.value !== 'remove')) return
  const launch = prepareFlight('library', event)
  saving.value = true
  emit('busy', true)
  issue.value = ''
  try {
    let message: string
    if (action === 'remove') {
      await $fetch('/api/library/bookmark', { method: 'DELETE', body: { novelId: props.localId, libraryId: props.current!.id } })
      message = 'Removed from ' + props.current!.name + '. Downloads kept.'
    } else {
      if (action === 'create') {
        selected = await $fetch<Shelf>('/api/libraries', { method: 'POST', body: { name: name.value.trim(), isPrivate: privateShelf.value } })
        choices.value.push(selected!)
        dialog.value = 'choose'
      }
      if (props.localId) {
        await $fetch('/api/library/bookmark', { method: 'PATCH', body: { novelId: props.localId, libraryId: selected!.id } })
      } else {
        await $fetch('/api/library/bookmark', { method: 'POST', body: { sourceSite: props.site, sourceNovelId: props.bookId, libraryId: selected!.id } })
      }
      message = (props.current ? 'Moved to ' : 'Added to ') + selected!.name + '.'
    }
    cache.value = {}
    dialog.value = null
    if (action !== 'remove') launch()
    emit('changed', message)
  } catch (cause: any) {
    issue.value = cause.data?.data?.message || cause.data?.statusMessage || 'Could not update this bookmark.'
    if (!dialog.value) dialog.value = 'choose'
  } finally { saving.value = false; emit('busy', false) }
}
</script>

<template>
  <span class="title-shelf" :class="{ adding: !current && !loading }">
    <span v-if="loading && !current" class="shelf-placeholder" role="status" aria-label="Loading library" />
    <template v-else>
      <button type="button" :aria-haspopup="quick ? undefined : 'dialog'" :disabled="locked"
        :aria-label="current ? 'In ' + current.name + ', change library' : quick ? 'Add to ' + title : 'Add to library'" @click="quick ? change($event, 'choose', remembered) : open()">
        <ActionIcon :name="current ? 'library' : 'plus'" :hint="!current && !locked" /><span class="truncate">{{ title }}</span><ActionIcon v-if="!quick" name="down" :hint="!!current && !locked" />
      </button>
      <button v-if="quick" type="button" class="other-shelf" aria-label="Choose library" aria-haspopup="dialog" :disabled="locked" @click="open"><ActionIcon name="down" /></button>
    </template>
    <Teleport v-if="dialog" to="body">
    <AppDialog :title="dialog === 'remove' ? 'Remove bookmark?' : dialog === 'create' ? 'New library' : 'Select library'" @close="close">
      <template v-if="dialog === 'choose'">
        <LoadingSkeleton v-if="fetching" variant="chapters" :count="3" label="Loading libraries" />
        <div v-else class="grid gap-2">
          <button v-for="shelf in choices" :key="shelf.id" class="btn btn-quiet justify-between" :disabled="locked" @click="shelf.id === current?.id ? close() : change($event, 'choose', shelf)">
            <span class="flex items-center gap-2 min-w-0"><ActionIcon name="library" /><span class="truncate">{{ shelf.name }}</span></span><span v-if="shelf.id === current?.id" class="text-xs text-gold">Current</span>
          </button>
          <button v-if="issue && !choices.length" class="btn btn-quiet" @click="open">Retry</button>
          <button class="btn btn-primary" :disabled="locked" @click="issue = ''; dialog = 'create'"><ActionIcon name="plus" /> New library</button>
          <button v-if="current && localId" class="btn btn-quiet text-[#efa58b]" :disabled="locked" @click="issue = ''; dialog = 'remove'"><ActionIcon name="remove" /> Remove from library</button>
        </div>
      </template>
      <div v-else-if="dialog === 'remove'">
        <p class="text-sm text-muted">Remove this bookmark from {{ current?.name }}? Downloads and reading progress will stay on this computer.</p>
        <div class="mt-4 flex flex-wrap justify-end gap-2">
          <button class="btn btn-quiet" :disabled="locked" @click="close">Cancel</button>
          <button class="btn btn-danger" :disabled="locked" @click="change($event, 'remove')">Remove bookmark</button>
        </div>
      </div>
      <form v-else class="grid gap-3" @submit.prevent="change($event, 'create')">
        <label class="grid gap-1 text-sm">Library name<input v-model="name" required maxlength="60" class="field" /></label>
        <label class="flex items-center gap-2 text-sm"><input v-model="privateShelf" type="checkbox" /> Private library</label>
        <div class="flex gap-2"><button type="button" class="btn btn-quiet" :disabled="locked" @click="issue = ''; dialog = 'choose'"><ActionIcon name="back" /> Back</button>
          <button class="btn btn-primary" :disabled="locked || !name.trim()"><ActionIcon name="plus" /> Create and add</button></div>
      </form>
      <p v-if="issue" role="alert" class="mt-2 text-sm text-red-300">{{ issue }}</p>
    </AppDialog>
    </Teleport>
  </span>
</template>

<style scoped>
.title-shelf, .title-shelf > button { display:inline-flex; align-items:center; min-width:0; max-width:100%; min-height:28px; color:var(--accent); font-size:.78rem; }
.title-shelf > button { gap:5px; }
.title-shelf > button > svg { flex-shrink:0; }
.title-shelf > button.other-shelf { flex-shrink:0; justify-content:center; width:34px; }
.title-shelf.adding { color:#a9ebd3; background:#69d9b51a; border-radius:8px; box-shadow:inset 0 0 0 1px #8ee4c735; }
.title-shelf.adding > button { color:inherit; font-weight:600; padding-inline:7px; }
.title-shelf.adding > button:first-child > svg:first-child { font-size:16px; stroke-width:2.15; }
.title-shelf.adding > button.other-shelf { position:relative; width:33px; padding-inline:5px; }
.title-shelf.adding > button.other-shelf::before { content:''; position:absolute; left:0; top:6px; bottom:6px; width:1px; background:#a9ebd346; }
.title-shelf.adding > button:active { background:#8ee4c725; border-radius:8px; }
.shelf-placeholder { width:6.25rem; max-width:100%; height:.8rem; border-radius:4px; background:#ffffff12; }
</style>
