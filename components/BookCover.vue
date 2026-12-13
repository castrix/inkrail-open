<script setup lang="ts">
const props = defineProps<{ src?: string | null, title?: string }>()
const emit = defineEmits<{ ready: [image: HTMLImageElement] }>()
const failed = ref(false)
const loaded = ref(false)
const image = ref<HTMLImageElement>()
function ready() {
  if (loaded.value || !image.value?.naturalWidth) return
  loaded.value = true
  emit('ready', image.value)
}
onMounted(() => { if (image.value?.complete) ready() })
watch(() => props.src, () => { failed.value = false; loaded.value = false })
</script>
<template>
  <div class="relative overflow-hidden bg-ink" :class="{ 'loading-art': src && !loaded && !failed }">
    <img v-if="src && !failed" ref="image" @load="ready" :src="src" :alt="title || ''" loading="lazy" decoding="async" class="h-full w-full object-cover" @error="failed = true" />
    <div v-else class="cover-monogram grid h-full place-items-center p-2 text-center font-serif text-gold" :style="{ '--hue': ((title?.codePointAt(0) || 0) * 29) % 360 }" role="img" :aria-label="title ? `No cover available for ${title}` : 'No cover available'">{{ title?.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('') || 'I' }}</div>
  </div>
</template>
