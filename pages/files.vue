<script setup lang="ts">
import { baiduFile } from '~/shared/utils/baidu-stream'
type Directory = {cdn?: boolean, provider?: 'baidu' | 'r2', entries:{name:string, directory:boolean}[], page:number, pages:number}
const route = useRoute()
const path = computed(() => String(route.query.path || ''))
const listing = computed(() => ({path:path.value, page:String(route.query.page || '1')}))
const {data, error, pending, refresh} = await useLazyFetch<Directory>('/api/files',{query:listing})
const parent = computed(() => path.value.split('/').slice(0,-1).join('/'))
function child(name:string) { return [path.value,name].filter(Boolean).join('/') }
const transferring = ref('')
const percent = ref(0)
let transfer: AbortController | undefined
function stop() {
  transfer?.abort()
  transferring.value = ''
}
watch(path, stop)
onBeforeUnmount(stop)
async function download(event: MouseEvent, name: string) {
  if (!data.value?.cdn || data.value.provider === 'r2' || navigator.serviceWorker?.controller || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return
  event.preventDefault()
  if (transferring.value === name) return stop()
  if (transferring.value) return
  const href = (event.currentTarget as HTMLAnchorElement).href
  const controller = new AbortController()
  transfer = controller
  transferring.value = name
  percent.value = 0
  try {
    const blob = await baiduFile(href, controller.signal, ratio => { percent.value = Math.floor(ratio * 100) })
    if (controller.signal.aborted) { if (blob) URL.revokeObjectURL(blob); return }
    if (!blob) return location.assign(href)
    const save = document.createElement('a')
    save.download = name
    save.href = blob
    document.body.appendChild(save)
    save.click()
    save.remove()
    setTimeout(() => URL.revokeObjectURL(blob), 60000)
  } catch {
    if (!controller.signal.aborted) location.assign(href)
  } finally {
    if (transfer === controller) transferring.value = ''
  }
}
</script>
<template>
  <div class="mx-auto max-w-4xl px-4 py-6">
    <header class="shelf-title"><h1>Downloaded files</h1></header>
    <NuxtLink v-if="path" class="btn btn-quiet mb-4" :to="{path:'/files',query:{path:parent || undefined}}"><ActionIcon name="back" /> Parent folder</NuxtLink>
    <h2 v-if="path" class="mb-3 break-all text-sm text-muted">{{ path }}</h2>
    <p v-if="error" role="alert">Could not open this folder. <button class="text-gold" @click="refresh()">Retry</button></p>
    <LoadingSkeleton v-else-if="pending || !data" label="Opening folder" :count="7" />
    <ul v-else-if="data?.entries.length" class="file-list surface divide-y divide-white/10 rounded-xl">
      <li v-for="item in data.entries" :key="item.name">
        <NuxtLink v-if="item.directory" class="flex min-h-12 items-center justify-between gap-3 break-all p-3" :to="{path:'/files',query:{path:child(item.name)}}">{{ item.name }} <ActionIcon name="next" /></NuxtLink>
        <a v-else class="flex min-h-12 items-center justify-between gap-3 break-all p-3" :class="{ 'opacity-50': transferring && transferring !== item.name }" @click="download($event, item.name)" :href="'/api/files?path='+encodeURIComponent(child(item.name))+(data.cdn ? '&delivery=' + (data.provider || 'baidu') : '')">{{ item.name }} <span v-if="transferring === item.name" class="shrink-0 text-sm tabular-nums text-gold">Cancel · {{ percent }}%</span><ActionIcon v-else name="download" class="text-gold" hint /></a>
      </li>
    </ul>
    <p v-else class="text-muted">This folder is empty.</p>
    <nav v-if="!pending && data && data.pages>1" class="mt-4 flex items-center justify-between" aria-label="Folder pages">
      <NuxtLink v-if="data.page>1" class="btn btn-quiet" :to="{query:{path,page:data.page-1}}">Previous</NuxtLink>
      <span>{{ data.page }} / {{ data.pages }}</span><NuxtLink v-if="data.page<data.pages" class="btn btn-quiet" :to="{query:{path,page:data.page+1}}">Next</NuxtLink>
    </nav>
  </div>
</template>
