<script setup lang="ts">
const props = defineProps<{ id: string; slug: string; title: string; chapterCount: number }>()
const emit = defineEmits<{ notice: [message: string] }>()
const copies = ref(0)
const saving = ref(false)
const epub = ref(false)
const listed = ref(false)
let revision = 0
const update = computed(() => copies.value > 0 && props.chapterCount > copies.value)
const saved = computed(() => copies.value > 0 && !update.value)
const encoded = computed(() => encodeURIComponent(props.slug))
const caption = computed(() => saving.value ? 'Saving…' : update.value ? 'Update' : 'Save offline')

// This same module is cached by archive-worker.js for the standalone reader.
const script = '/offline-books.js'
const storage = () => import(/* @vite-ignore */ script) as Promise<typeof import('~/public/offline-books.js')>
async function inspectCopy() {
  if (saving.value) return
  const run = ++revision
  try {
    const local = await storage()
    if (run !== revision) return
    epub.value = local.prefersExport()
    listed.value = epub.value && local.inExportList(props.slug)
    if (!epub.value) {
      const count = await local.savedCount(props.slug)
      if (run === revision) copies.value = count
    }
  } catch { /* A transient failure must not prevent retrying a save. */ }
}
onMounted(() => {
  void inspectCopy()
  window.addEventListener('pageshow', inspectCopy)
  window.addEventListener('focus', inspectCopy)
  window.addEventListener('storage', inspectCopy)
})
onBeforeUnmount(() => {
  window.removeEventListener('pageshow', inspectCopy)
  window.removeEventListener('focus', inspectCopy)
  window.removeEventListener('storage', inspectCopy)
})
async function save(event: MouseEvent) {
  if (saving.value) return
  const launch = prepareFlight('offline', event)
  revision++
  saving.value = true
  emit('notice', '')
  try {
    const local = await storage()
    epub.value = local.prefersExport()
    try {
      if (epub.value) {
        const started = local.addExport({ id:props.id, slug:props.slug, title:props.title })
        listed.value = true
        launch()
        emit('notice', 'Preparing EPUB. Check progress in Offline library.')
        const run = revision
        void started.then(state => {
          if (run !== revision) return
          if (!state) emit('notice', 'Saved to the list. Reconnect and open Offline library to start the export.')
          else if (state.phase === 'ready') emit('notice', 'EPUB ready. Download it in Offline library.')
          else if (state.phase === 'incomplete') emit('notice', state.downloading
            ? 'EPUB will build after the chapters download.'
            : 'Finish downloading the chapters to build this EPUB.')
          else if (state.phase === 'missing' || state.phase === 'failed')
            emit('notice', 'Couldn’t prepare this book. Check Offline library.')
        })
        return
      }
      const book = await local.saveCopy(props.slug)
      copies.value = book.chapters.length
      launch()
      emit('notice', 'Saved on this device. Tap the bookmark in the header to read offline.')
    } catch (error) { emit('notice', local.saveError(error)) }
  } catch { emit('notice', 'Connect to Inkrail and try saving again.') }
  finally { saving.value = false }
}
</script>

<template>
  <a v-if="listed" href="/offline.html#exports" class="btn btn-quiet text-gold" aria-label="Open EPUB exports">
    <ActionIcon name="check" /> In exports
  </a>
  <a v-else-if="saved" :href="'/offline.html#book=' + encoded" class="btn btn-quiet text-gold" aria-label="Open saved novel">
    <ActionIcon name="check" /> Saved
  </a>
  <button v-else class="btn btn-quiet" type="button" :disabled="saving" :aria-busy="saving"
    :title="epub ? 'Prepare EPUB in Offline library' : undefined" :aria-label="update ? 'Update offline copy' : 'Save offline'" @click="save">
    <ActionIcon :name="saving ? 'waiting' : update ? 'retry' : 'bookmark'" /> {{ caption }}
  </button>
</template>
