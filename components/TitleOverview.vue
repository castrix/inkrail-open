<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount, useId } from 'vue'

const props = defineProps<{ title: string, cover?: string | null, description?: string | null, compactSynopsis?:boolean }>()
const backdrop = ref<HTMLCanvasElement>()
// Paint the ambient colour once from the decoded cover. A full-size CSS
// blur behind an animated overlay is particularly costly in WebKit.
function paintBackdrop(image: HTMLImageElement) {
  const canvas = backdrop.value
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return
  const canBlur = 'filter' in ctx
  const factor = (canBlur ? 48 : 18) / Math.max(image.naturalWidth, image.naturalHeight)
  canvas.width = Math.max(1, Math.round(image.naturalWidth * factor))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * factor))
  ctx.imageSmoothingQuality = 'high'
  if (canBlur) ctx.filter = 'blur(1.25px)'
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
}
const synopsis = ref<HTMLElement>()
const expanded = ref(false)
const overflows = ref(false)
const synopsisId = useId()
let observer: ResizeObserver | undefined
let resizeFrame = 0
function measure() {
  const el = synopsis.value
  overflows.value = !!el && el.scrollHeight > parseFloat(getComputedStyle(el).lineHeight) * 2 + 1
}
onMounted(() => {
  // Showing the expansion link changes the height of the observed gallery
  // container. Let WebKit finish delivering the current resize first.
  observer = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame)
    resizeFrame = requestAnimationFrame(measure)
  })
  watch(synopsis, (el, prev) => {
    if (prev) observer?.unobserve(prev)
    if (el) observer?.observe(el)
    measure()
  }, { immediate: true, flush: 'post' })
})
watch(() => props.description, () => { expanded.value = false; measure() }, { flush: 'post' })
onBeforeUnmount(() => {
  observer?.disconnect()
  cancelAnimationFrame(resizeFrame)
})
</script>

<template>
  <section class="overview">
    <div class="identity">
      <div v-if="cover" class="backdrop" aria-hidden="true"><canvas :key="cover" ref="backdrop" /></div>
      <BookCover priority :src="cover" :title="title" class="cover" @ready="paintBackdrop" />
      <div class="metadata">
        <h1>{{ title }}</h1>
        <slot name="metadata" />
      </div>
    </div>
    <div class="overview-body">
      <div v-if="$slots.actions" class="options" role="group" aria-label="Library and download actions">
        <slot name="actions" />
      </div>
      <div v-if="description" :class="{ 'compact-synopsis': compactSynopsis }">
        <p :id="synopsisId" ref="synopsis" class="synopsis" :class="{ collapsed: !expanded }">{{ description }}</p>
        <button v-if="overflows" class="expand" type="button" :aria-expanded="expanded" :aria-controls="synopsisId" @click="expanded = !expanded">
          <ActionIcon v-if="compactSynopsis" name="down" />
          <span :class="{ 'sr-only':compactSynopsis }">{{ expanded ? 'Show less' : 'Read more' }}</span>
        </button>
      </div>
      <div v-if="$slots.tags" class="tags"><slot name="tags" /></div>
      <slot name="primary" />
    </div>
  </section>
</template>

<style scoped>
.overview { overflow: hidden; border: 1px solid #ffffff18; border-radius: 1rem; background: var(--panel); }
.identity { position: relative; isolation: isolate; display: grid; grid-template-columns: clamp(5rem,27%,7rem) minmax(0,1fr); gap: .85rem; align-items: center; padding: 1rem .875rem .75rem; }
.backdrop { position:absolute; inset:0; z-index:-1; overflow:hidden; }
.backdrop canvas { width:100%; height:100%; object-fit:cover; object-position:50% 35%; opacity:.25; }
.backdrop::after { content:''; position:absolute; inset:0; background:linear-gradient(0deg,var(--panel),transparent 90%); }
.cover { aspect-ratio:2/3; width:100%; border-radius:.6rem; box-shadow:0 2px 5px #0005; }
.metadata { min-width:0; display:grid; gap:.45rem; font-size:.81rem; line-height:1.35; overflow-wrap:anywhere; }
.overview .metadata h1 { font-family:Georgia,serif; font-size:1.4rem; font-weight:600; line-height:1.15; margin:0; }
.overview-body { display:grid; grid-template-columns:minmax(0,1fr); gap:.65rem; padding:0 .875rem .875rem; }
.options { display:flex; flex-wrap:wrap; align-items:center; gap:.375rem; min-width:0; }
.overview .options :deep(.btn), .overview .options :deep(.field) {
  min-height:2rem; max-width:100%; padding:.25rem .6rem; border-radius:.5rem; font-size:.8rem; line-height:1.25;
}
.overview .options :deep(select) { font-size:1rem; width:auto; max-width:min(12rem,100%); }
.synopsis { white-space:pre-line; overflow-wrap:anywhere; font-size:.875rem; line-height:1.4rem; color:#e1dce8; }
.collapsed { max-height:2.8rem; overflow:hidden; }
.expand { color:var(--accent); font-size:.8rem; padding:.35rem 0; }
.compact-synopsis { display:grid; grid-template-columns:minmax(0,1fr) 44px; align-items:start; min-height:2.8rem; }
.compact-synopsis .expand { display:grid; place-items:center; height:44px; font-size:1rem; }
.compact-synopsis .expand[aria-expanded=true] svg { transform:rotate(180deg); }
.tags { display:flex; gap:.35rem; overflow-x:auto; }
.tags :slotted(*) { flex:none; white-space:nowrap; }
.overview-body > :slotted(.btn) { width:100%; min-height:44px; border-radius:2rem; }
.overview:is(.novel-overview, .sync-overview, .bin-overview) .options {
  display:grid; grid-template-columns:1.16fr .92fr 1.1fr; max-width:19.375rem;
}
.overview:is(.novel-overview, .sync-overview, .bin-overview) .options :deep(.btn) { position:relative; padding-inline:3px; gap:5px; white-space:nowrap; }
.overview:is(.sync-overview, .bin-overview) .options { grid-template-columns:1fr 1.08fr .9fr; }
/* Keep the original 32px buttons. Extend touch targets into the space between rows. */
@media(pointer:coarse) {
  .overview:is(.novel-overview, .sync-overview, .bin-overview) .options :deep(.btn::after) { content:""; position:absolute; inset:-6px 0; }
}
@media(max-width:639px) {
  .overview .metadata h1 { font-size:1.16rem; }
}
@media(max-width:359px) {
  .overview:is(.novel-overview, .sync-overview, .bin-overview) .options :deep(.btn) { gap:3px; font-size:.75rem; }
}
@media(min-width:640px) {
  .identity { grid-template-columns:9rem minmax(0,1fr); gap:1.5rem; padding:1.5rem; }
  .overview .metadata h1 { font-size:2.25rem; }
  .overview-body { padding:0 1.5rem 1.5rem; }
  .overview-body > :slotted(.btn) { width:fit-content; min-width:12rem; }
}
</style>
