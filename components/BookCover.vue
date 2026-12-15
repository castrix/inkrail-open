<script setup lang="ts">
import { inject, watch } from 'vue'
import { galleryCacheKey } from '~/utils/gallery-cache'
import { observeThumbnail } from '~/shared/utils/thumbnail-viewport'
import { thumbnailAccept } from '~/shared/utils/gallery-thumbnails'
import { cloudPage } from '~/shared/utils/cloud-image'

const props = defineProps<{ src?: string | null, title?: string, priority?: boolean }>()
const emit = defineEmits<{ ready: [image: HTMLImageElement] }>()
const failed = ref(false)
const loaded = ref(false)
const image = ref<HTMLImageElement>()
const tile = ref<HTMLElement>()
const permitted = shallowRef<string>()
const { actual, tryLocal } = useCloudImage(() => props.priority ? props.src : permitted.value)
const cache = inject(galleryCacheKey, undefined)
let compressed: Blob | undefined
let release: (() => void) | undefined
let request: AbortController | undefined
let objectUrl: string | undefined

function clearRequest() {
  request?.abort()
  request = undefined
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = undefined
  compressed = undefined
}
function finish() {
  release?.()
  release = undefined
  clearRequest()
}
function ready() {
  if (loaded.value || !image.value?.naturalWidth) return
  loaded.value = true
  if (compressed && props.src) cache?.put(props.src, compressed)
  finish()
  emit('ready', image.value)
}
function unavailable(event: Event) {
  if (event.target !== image.value || !actual.value || tryLocal()) return
  failed.value = true
  finish()
}

// Only the source proxies generate separate previews. Saved page URLs are
// shared with the reader so it can reuse the same native image from cache.
async function start(url: string, preview?: Blob | null) {
  if (preview === null) {
    failed.value = true
    finish()
    return
  }
  if (preview) {
    compressed = preview
    objectUrl = URL.createObjectURL(preview)
    permitted.value = objectUrl
    return
  }
  if (!window.IntersectionObserver || (!url.startsWith('/api/manga/stream/') && !url.startsWith('/api/sources/'))) {
    permitted.value = url
    return
  }
  const controller = new AbortController()
  request = controller
  try {
    const response = await fetch(url, {
      signal: controller.signal, priority: 'low', redirect: 'manual',
      headers: { accept: thumbnailAccept }
    })
    if (controller.signal.aborted) return
    if (response.type === 'opaqueredirect') {
      // A CDN redirect may only support native image loading.
      request = undefined
      permitted.value = url
      return
    }
    if (!response.ok) throw new Error('Preview unavailable')
    const blob = await response.blob()
    if (controller.signal.aborted) return
    compressed = blob
    objectUrl = URL.createObjectURL(blob)
    permitted.value = objectUrl
  } catch {
    if (controller.signal.aborted) return
    failed.value = true
    finish()
  }
}
function cancel() {
  if (!request && !objectUrl && (!cloudPage(permitted.value) || actual.value)) return false
  clearRequest()
  permitted.value = undefined
  return true
}
onMounted(() => {
  watch([() => props.src, () => props.priority] as const, ([url, priority], _, cleanup) => {
    failed.value = false
    loaded.value = false
    if (url && !priority && tile.value) {
      const cached = cache?.get(url)
      release = observeThumbnail(tile.value, preview => start(url, cached || preview), cancel, cached ? '' : url)
    }
    cleanup(() => {
      finish()
      if (!loaded.value) image.value?.removeAttribute('src')
      permitted.value = undefined
    })
  }, { immediate: true })
  if (image.value?.complete) ready()
})
</script>
<template>
  <div ref="tile" class="relative overflow-hidden bg-ink" :class="{ 'loading-art': src && !loaded && !failed }">
    <img v-if="actual && !failed" :key="actual" ref="image" @load="ready" :src="actual" :alt="title || ''" :loading="priority ? 'eager' : 'lazy'" :fetchpriority="priority ? 'high' : 'low'" decoding="async" class="h-full w-full object-cover" @error="unavailable" />
    <div v-else-if="!src || failed" class="cover-monogram grid h-full place-items-center p-2 text-center font-serif text-gold" :style="{ '--hue': ((title?.codePointAt(0) || 0) * 29) % 360 }" role="img" :aria-label="title ? `No cover available for ${title}` : 'No cover available'">{{ title?.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('') || 'I' }}</div>
  </div>
</template>
