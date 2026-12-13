<script setup lang="ts">
const props = defineProps<{ src: string, kind: 'video' | 'audio', name: string }>()
const poster = computed(() => props.kind === 'video' ? props.src.replace(/\/media(?=\?|$)/, '/image') : undefined)
const player = ref<HTMLMediaElement>()
const failed = ref(false), revision = ref(0)
let visibility: IntersectionObserver | undefined
function exclusivePlayback() {
  document.querySelectorAll<HTMLMediaElement>('.reader-media video, .reader-media audio').forEach(media => { if (media !== player.value) media.pause() })
}
function retry() { failed.value = false; revision.value++ }
onMounted(() => {
  visibility = new IntersectionObserver(entries => { if (!entries[0]?.isIntersecting) player.value?.pause() })
  if (player.value) visibility.observe(player.value)
})
onBeforeUnmount(() => { visibility?.disconnect(); player.value?.pause() })
</script>
<template>
  <div class="reader-media mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-6" @click.stop @touchstart.stop @touchend.stop>
    <p class="break-words text-center text-sm text-white/70">{{ name }}</p>
    <video v-if="kind === 'video'" ref="player" :key="revision" :src="src" :poster="poster" controls playsinline preload="metadata" :aria-label="name" class="max-h-[65dvh] w-full rounded-lg bg-black" @play="exclusivePlayback" @error="failed = true" />
    <div v-else class="rounded-2xl border border-white/10 bg-white/5 px-4 py-8"><p class="mb-5 text-center text-3xl" aria-hidden="true"><ActionIcon name="audio" /></p><audio ref="player" :key="revision" :src="src" controls preload="metadata" :aria-label="name" class="w-full" @play="exclusivePlayback" @error="failed = true" /></div>
    <p v-if="failed" role="alert" class="text-center text-sm text-[#efa58b]">Could not play this file. Your browser may not support its codec. <button class="text-gold underline" @click="retry">Retry</button> · <a :href="src" download class="text-gold underline">Download file</a></p>
  </div>
</template>
