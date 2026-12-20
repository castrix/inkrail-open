<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { r2BinManifest } from '~/server/services/r2-bin-catalog'
import { cloudFileKind, cloudFileUrl, cloudReadPath } from '~/shared/utils/cloud-bin'

type Manifest = NonNullable<Awaited<ReturnType<typeof r2BinManifest>>>
const props = defineProps<{ manifest: Manifest; file: Manifest['items'][number]; backTo: string }>()
const route = useRoute()
const positions = useCloudBinPositions()
const text = cloudFileKind(props.file.name) === 'text'
const { data, error, refresh } = useFetch('/api/settings/cloud/r2-recently-deleted/text', {
  query: { id: props.file.id }, server: false, immediate: text, retry: 0
})
const theme = ref<'dark' | 'sepia' | 'light'>('dark')
const fontSize = ref(20)
const width = ref(760)
const chapterIndex = computed(() => props.manifest.chapters.findIndex(ch => ch.id === props.manifest.activeChapter))
const fileIndex = computed(() => props.manifest.items.findIndex(item => item.id === props.file.id))
const label = computed(() => props.manifest.chapters[chapterIndex.value]?.label || props.file.name)
const url = computed(() => cloudFileUrl(props.file.id))
const fromBackup = route.query.from === 'backup' ? '&from=backup' : ''
function chapterLink(index: number) {
  return cloudReadPath(props.manifest.titleId, props.manifest.chapters[index]?.id) + fromBackup
}
function fileLink(index: number) {
  return cloudReadPath(props.manifest.titleId, props.manifest.activeChapter, props.manifest.items[index]?.id) + fromBackup
}
onMounted(() => {
  window.scrollTo(0, 0)
  if (!text) return
  positions.value[props.manifest.titleId] = {
    chapter: props.manifest.activeChapter, id: props.file.id, page: props.file.position
  }
  try {
    const saved = JSON.parse(localStorage.getItem('inkrail-reader') || '{}')
    if (['dark', 'light', 'sepia'].includes(saved.theme)) theme.value = saved.theme
    if (saved.fontSize >= 15 && saved.fontSize <= 30) fontSize.value = Number(saved.fontSize)
    if (saved.contentWidth >= 360 && saved.contentWidth <= 1200) width.value = Number(saved.contentWidth)
  } catch { /* Use reader defaults when storage is disabled. */ }
})
watch([theme, fontSize], () => {
  try {
    const saved = JSON.parse(localStorage.getItem('inkrail-reader') || '{}')
    localStorage.setItem('inkrail-reader', JSON.stringify({ ...saved, theme: theme.value, fontSize: fontSize.value }))
  } catch { /* Reading still works. */ }
})
</script>

<template>
  <div class="reader-surface bin-document" :class="theme">
    <header>
      <NuxtLink :to="backTo"><ActionIcon name="back" /> Back</NuxtLink>
      <div class="min-w-0 text-center">
        <p class="truncate text-sm font-semibold">{{ manifest.title }}</p>
        <p class="text-xs opacity-70">Cloud Bin · R2</p>
      </div>
      <a v-if="error?.statusCode !== 410 && error?.statusCode !== 404" :href="url" target="_blank" rel="noopener noreferrer" aria-label="Open original file" title="Open original file"><ActionIcon name="external" /></a>
    </header>
    <article :style="{ maxWidth: width + 'px' }">
      <template v-if="text && !error">
        <LoadingSkeleton v-if="!data" variant="chapters" label="Opening text" :count="6" />
        <template v-else>
          <h1>{{ data.title || label }}</h1>
          <div class="font-serif" :style="{ fontSize: fontSize + 'px', lineHeight: 1.9 }">
            <p v-for="(paragraph, index) in data.paragraphs" :key="index" class="mb-5 whitespace-pre-wrap">{{ paragraph }}</p>
          </div>
        </template>
      </template>
      <CloudBinState v-else-if="error?.statusCode === 410 || error?.statusCode === 404" :status="error.statusCode" />
      <div v-else class="file-state">
        <ShelfIllustration scene="cloud" />
        <h1>{{ label }}</h1>
        <p v-if="error" role="alert">{{ error.statusCode === 413 ? 'This text is too large to preview.' : 'Couldn’t load the R2 copy.' }}</p>
        <p v-else>Open the original file from R2 to view it.</p>
        <div class="flex flex-wrap justify-center gap-2">
          <button v-if="error && error.statusCode !== 413" class="btn btn-quiet" @click="refresh()"><ActionIcon name="retry" /> Retry</button>
          <a :href="url" class="btn btn-primary" target="_blank" rel="noopener noreferrer"><ActionIcon name="external" /> Open R2 file</a>
        </div>
      </div>
      <nav v-if="manifest.items.length > 1" aria-label="File navigation">
        <NuxtLink v-if="fileIndex > 0" replace :to="fileLink(fileIndex - 1)"><ActionIcon name="back" /> Previous file</NuxtLink>
        <NuxtLink v-if="fileIndex + 1 < manifest.items.length" replace :to="fileLink(fileIndex + 1)">Next file <ActionIcon name="next" /></NuxtLink>
      </nav>
      <nav v-if="manifest.chapters.length > 1" aria-label="Chapter navigation">
        <NuxtLink v-if="chapterIndex > 0" replace :to="chapterLink(chapterIndex - 1)" aria-label="Previous chapter"><ActionIcon name="back" /></NuxtLink>
        <select aria-label="Chapter" :value="chapterIndex" @change="navigateTo(chapterLink(Number(($event.target as HTMLSelectElement).value)), { replace: true })">
          <option v-for="(ch, index) in manifest.chapters" :key="ch.id" :value="index">{{ ch.label }}</option>
        </select>
        <NuxtLink v-if="chapterIndex + 1 < manifest.chapters.length" replace :to="chapterLink(chapterIndex + 1)" aria-label="Next chapter"><ActionIcon name="next" /></NuxtLink>
      </nav>
    </article>
    <footer v-if="text && data" aria-label="Reading settings">
      <select v-model="theme" aria-label="Reading theme">
        <option value="dark">Dark</option><option value="sepia">Sepia</option><option value="light">Light</option>
      </select>
      <button aria-label="Decrease font size" :disabled="fontSize <= 15" @click="fontSize--">A−</button>
      <output aria-label="Font size">{{ fontSize }}</output>
      <button aria-label="Increase font size" :disabled="fontSize >= 30" @click="fontSize++">A+</button>
    </footer>
  </div>
</template>

<style scoped>
.bin-document { background:#15141d; color:#f0ebea; overflow-wrap:anywhere; }
.sepia { color-scheme:light; background:#f0e7d2; color:#302a20; }
.light { color-scheme:light; background:#f8f8f5; color:#20221f; }
header { position:sticky; top:0; z-index:2; display:grid; grid-template-columns:70px minmax(0,1fr) 70px; align-items:center; background:inherit; border-bottom:1px solid color-mix(in srgb,currentColor 14%,transparent); padding:8px 12px; }
header a, nav a { display:inline-flex; align-items:center; justify-content:center; gap:4px; min-width:44px; min-height:44px; font-size:.88rem; font-weight:600; }
header a:last-child { justify-self:end; font-size:19px; }
article { margin:auto; padding:clamp(24px,5vw,54px) 20px calc(110px + env(safe-area-inset-bottom)); }
h1 { font:600 clamp(1.65rem,5vw,2.25rem)/1.2 var(--display); margin-bottom:1.35rem; text-wrap:balance; }
nav, footer { display:flex; align-items:center; justify-content:center; }
nav { margin-top:24px; gap:8px; }
nav a, nav select { border:1px solid color-mix(in srgb,currentColor 18%,transparent); border-radius:12px; padding:0 10px; }
select { color:inherit; background:inherit; }
nav select { min-width:0; flex:1; }
footer { position:fixed; z-index:2; bottom:max(16px,env(safe-area-inset-bottom)); left:50%; transform:translateX(-50%); border-radius:14px; box-shadow:0 8px 30px #0003; border:1px solid color-mix(in srgb,currentColor 15%,transparent); font-size:.875rem; padding:2px 8px; background:inherit; }
footer select { margin-right:10px; }
.file-state { display:grid; justify-items:center; gap:16px; margin-top:6vh; text-align:center; }
.file-state .shelf-art { width:160px; }
.file-state h1 { font-size:1.5rem; margin:0; }
.file-state p { font-size:.9rem; opacity:.8; }
</style>
