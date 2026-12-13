<script setup lang="ts">
const url = ref(''), error = ref(''), notice = ref(''), busy = ref(false)
const { data: jobs, error: jobsError, refresh } = await useLazyFetch<any[]>('/api/archives')
const libraryCache = useState('library-pages-v2', () => ({}))
useVisiblePolling(async () => { await refresh(); libraryCache.value = {} }, 2500)
const sourceUrl = (job: any) => { try { return JSON.parse(job.payload).url } catch { return '' } }
const size = (kib: number) => kib >= 1024 * 1024 ? `${(kib / (1024 * 1024)).toFixed(2)} GB` : `${(kib / 1024).toFixed(1)} MB`
async function paste() { try { url.value = await navigator.clipboard.readText() } catch { error.value = 'Use your keyboard or long-press to paste the URL.' } }
async function download(event: SubmitEvent) {
  const launch = prepareFlight('workspace', event)
  busy.value = true; error.value = ''; notice.value = ''
  try {
    const job: any = await $fetch('/api/archives', { method: 'POST', body: { url: url.value } })
    if (job.status === 'PENDING') launch()
    notice.value = job.status === 'COMPLETED' ? 'This archive is already in your library.' : 'Download queued.'
    url.value = ''; await refresh()
  } catch (e: any) { error.value = e?.data?.statusMessage || 'Could not queue archive.' }
  finally { busy.value = false }
}
async function retry(event: MouseEvent, id: string) {
  const launch = prepareFlight('workspace', event)
  try { await $fetch(`/api/jobs/${id}/resume`, { method: 'POST' }); launch(); await refresh() }
  catch (e: any) { error.value = e?.data?.statusMessage || 'Could not retry download.' }
}
</script>

<template>
  <div class="mx-auto max-w-4xl px-3 pb-24 pt-3 sm:px-5">
    <NuxtLink to="/sources" class="text-sm text-muted"><ActionIcon name="back" /> Sources</NuxtLink>
    <h1 class="mt-2 font-serif text-2xl font-semibold">Archive Collection</h1>
    <form class="surface mt-3 rounded-xl p-3" @submit.prevent="download">
      <label for="archive-url" class="mb-2 block text-sm font-semibold">Post or archive URL</label>
      <input id="archive-url" v-model="url" type="url" required placeholder="https://www.instagram.com/p/…" class="w-full rounded-xl border border-white/15 bg-ink px-3 py-3 text-sm" />
      <div class="mt-3 flex gap-3"><button type="button" class="btn btn-quiet" @click="paste">Paste</button><button type="submit" class="btn btn-primary" :disabled="busy || !url.trim()">{{ busy ? 'Queueing…' : 'Download' }}</button></div>
      <p v-if="notice" role="status" class="mt-3 text-sm text-gold">{{ notice }}</p><p v-if="error" role="alert" class="mt-3 text-sm text-[#efa58b]">{{ error }}</p>
    </form>
    <h2 class="mt-4 text-lg font-semibold">Downloads</h2>
    <p v-if="jobsError && !jobs" role="alert">Could not load downloads. <button class="text-gold" @click="refresh()">Retry</button></p>
    <LoadingSkeleton v-else-if="!jobs" class="mt-4" variant="jobs" label="Loading downloads" />
    <p v-else-if="!jobs.length" class="mt-4 text-sm text-muted">No downloads yet.</p>
    <article v-for="job in jobs" :key="job.id" class="surface mt-2 rounded-xl p-3">
      <p class="break-words text-sm font-semibold">{{ job.novel?.titleOriginal || sourceUrl(job) }}</p>
      <div class="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted"><span>{{ job.status === 'RUNNING' && job.total && job.progress >= job.total ? 'Indexing images…' : job.status === 'PENDING' ? 'Queued' : job.status === 'RUNNING' ? 'Downloading…' : job.status === 'COMPLETED' ? 'Added to library' : job.status }}</span><span v-if="job.total">{{ size(job.progress) }} / {{ size(job.total) }}</span><span v-else-if="job.progress">{{ size(job.progress) }}</span></div>
      <progress v-if="['PENDING', 'RUNNING'].includes(job.status) && job.total" :value="job.progress" :max="job.total" class="mt-3 h-2 w-full accent-[#c9a96e]" />
      <p v-if="job.error" class="mt-2 text-xs text-[#efa58b]">{{ job.error }}</p>
      <div class="mt-3 flex gap-3"><NuxtLink v-if="job.status === 'COMPLETED' && job.novel" :to="`/manga/${job.novel.slug}/read`" class="btn btn-primary">Read</NuxtLink><NuxtLink v-if="job.status === 'COMPLETED' && job.novel" :to="`/manga/${job.novel.slug}`" class="btn btn-quiet">View in library</NuxtLink><button v-if="job.status === 'FAILED'" class="btn btn-quiet" @click="retry($event, job.id)">Retry</button></div>
    </article>
  </div>
</template>
