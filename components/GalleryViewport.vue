<script setup lang="ts">
import { galleryPreviewSize, galleryWindow } from '~/shared/utils/gallery-window'
import { GalleryCache, galleryCacheKey } from '~/utils/gallery-cache'

const props = defineProps<{ pages: any[], archive: boolean, busy: boolean }>()
provide(galleryCacheKey, new GalleryCache())
const grid = ref<HTMLFieldSetElement>()
const long = computed(() => props.pages.length > galleryPreviewSize)
const current = ref(0)
const picked = ref<number>()
const view = shallowRef({ start: 0, end: galleryPreviewSize, visibleStart: 0, visibleEnd: 0, before: 0, after: 0 })
const tiles = computed(() => props.pages.slice(view.value.start, view.value.end))
let main: HTMLElement | null
let resize: ResizeObserver | undefined
let frame = 0
let columns = 0, pitch = 0, imageHeight = 0
let browsing = false

// On phones the shell scrolls <main>. On desktop the window scrolls below
// the fixed header. In both cases exclude the sticky jump controls.
function bounds() {
  const element = grid.value!
  const mobile = window.matchMedia('(max-width:959px)').matches
  const rect = mobile && main ? main.getBoundingClientRect() : null
  const y = element.getBoundingClientRect().top
  const bar = long.value ? element.previousElementSibling?.getBoundingClientRect().height || 0 : 0
  return {
    root: rect ? main! : window,
    top: (rect?.top ?? 68) + bar - y,
    bottom: (rect?.bottom ?? window.innerHeight) - y
  }
}

function update() {
  frame = 0
  if (!grid.value || !pitch) return
  const { top, bottom } = bounds()
  const count = props.pages.length
  const next = galleryWindow(count, columns, pitch, imageHeight, top, bottom)
  const old = view.value
  if (next.start !== old.start || next.end !== old.end || next.visibleStart !== old.visibleStart ||
      next.visibleEnd !== old.visibleEnd || next.before !== old.before || next.after !== old.after) view.value = next
  browsing = top >= -12
  if (picked.value !== undefined && (picked.value < next.visibleStart || picked.value >= next.visibleEnd)) picked.value = undefined
  const atEnd = next.visibleEnd === count && bottom >= Math.ceil(count / columns) * pitch - 14
  current.value = picked.value ?? (atEnd ? count - 1 : Math.min(count - 1, next.visibleStart))
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(update)
}

function jump(index: number, focus = false) {
  if (!pitch || !grid.value || index < 0 || index >= props.pages.length) return
  picked.value = index
  const { root, top } = bounds()
  // An instant jump avoids ever requesting the rows between here and the destination.
  const delta = Math.floor(index / columns) * pitch - top - 8
  root.scrollBy({ top: delta, behavior: 'instant' })
  cancelAnimationFrame(frame)
  update()
  if (focus) nextTick(() => grid.value?.querySelector<HTMLAnchorElement>('[data-index="' + index + '"] a')?.focus({ preventScroll: true }))
}

function navigate(event: KeyboardEvent) {
  if (!(event.target instanceof HTMLAnchorElement) || event.altKey || event.metaKey || event.ctrlKey) return
  const index = Number(event.target.closest('article')?.dataset.index)
  const targets: Record<string, number> = {
    Home: 0, End: props.pages.length - 1, ArrowLeft: index - 1, ArrowRight: index + 1,
    ArrowUp: index - columns, ArrowDown: index + columns
  }
  const target = targets[event.key]
  if (target === undefined) return
  event.preventDefault()
  jump(target, true)
}

function measure() {
  cancelAnimationFrame(frame)
  frame = 0
  const element = grid.value
  const card = element?.firstElementChild
  if (!element || !card) return
  const styles = getComputedStyle(element)
  // Chromium can report an unresolved repeat() on a grid fieldset.
  // Use the widths that were actually laid out, including fractional gaps.
  const size = card.getBoundingClientRect()
  const gap = parseFloat(styles.columnGap)
  const cols = Math.round((element.getBoundingClientRect().width + gap) / (size.width + gap))
  const step = size.height + parseFloat(styles.rowGap)
  if (!cols || !step) return
  const restore = pitch > 0 && browsing && (cols !== columns || step !== pitch)
  const anchor = current.value
  columns = cols
  pitch = step
  imageHeight = card.firstElementChild!.getBoundingClientRect().height
  if (restore) {
    // Resize the spacers around the destination before scrolling. Rendering
    // the old pixel offset with new columns would start an unrelated batch.
    const { top, bottom } = bounds()
    const offset = Math.floor(anchor / columns) * pitch - 8
    view.value = galleryWindow(props.pages.length, columns, pitch, imageHeight, offset, offset + bottom - top)
    nextTick(() => jump(anchor))
  } else update()
}

onMounted(() => {
  main = grid.value?.closest('main') || null
  measure()
  main?.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('resize', scheduleMeasure, { passive: true })
  resize = new ResizeObserver(scheduleMeasure)
  if (grid.value) {
    resize.observe(grid.value)
    const title = grid.value.closest('.title-index')
    if (title) resize.observe(title)
  }
  if (main) resize.observe(main)
})
function scheduleMeasure() {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(measure)
}
watch(() => props.pages.length, () => {
  if (view.value.start >= props.pages.length) view.value = { ...view.value, start: 0 }
  nextTick(measure)
})
onBeforeUnmount(() => {
  main?.removeEventListener('scroll', schedule)
  window.removeEventListener('scroll', schedule)
  window.removeEventListener('resize', scheduleMeasure)
  resize?.disconnect()
  cancelAnimationFrame(frame)
})
</script>

<template>
  <div class="gallery-viewport">
    <GalleryJump v-if="long" :pages="pages" :current="current" :archive="archive" @jump="jump" />
    <fieldset id="gallery-page-previews" ref="grid" :disabled="busy" :aria-label="archive ? 'Archive files' : 'Page previews'"
      class="relative grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3 md:grid-cols-6 lg:grid-cols-8"
      :class="{ 'mt-5': !long }" :style="{ paddingTop: view.before + 'px', paddingBottom: view.after + 'px' }" @keydown="navigate">
      <article v-for="(page, i) in tiles" :key="page.sourcePageId" :data-index="view.start+i"
        :aria-posinset="view.start+i+1" :aria-setsize="pages.length" :class="{ 'jump-target': picked === view.start + i }"
        class="surface group min-w-0 overflow-hidden rounded-xl">
        <slot :page="page" :inView="view.start+i >= view.visibleStart && view.start+i < view.visibleEnd" />
      </article>
    </fieldset>
  </div>
</template>

<style scoped>
.gallery-viewport { overflow-anchor:none; }
/* Virtual spacers must take effect before scroll restoration, even with the
   global reduced-motion rule that sets a duration on every element. */
#gallery-page-previews { transition-property:none; }
article { position:relative; scroll-margin-block-start:58px; }
@media(min-width:960px) { article { scroll-margin-block-start:126px; } }
article.jump-target { border-color:var(--accent); box-shadow:0 0 0 1px var(--accent), 0 0 0 3px var(--accent-soft); }
article:has(:focus-visible) { outline:2px solid var(--accent); outline-offset:2px; }
.gallery-viewport :deep(.loading-art) {
  position:relative; overflow:hidden; animation:none;
  background:linear-gradient(145deg, var(--panel-soft), var(--panel));
}
.gallery-viewport :deep(.loading-art)::before {
  content:""; position:absolute; left:50%; top:50%; width:27%; aspect-ratio:1;
  transform:translate(-50%,-50%); opacity:.18; background:var(--muted);
  mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32' fill='none' stroke='black' stroke-width='1.7' stroke-linejoin='round'%3E%3Crect x='4' y='5' width='24' height='22' rx='4'/%3E%3Ccircle cx='11' cy='12' r='2.2'/%3E%3Cpath d='m4 23 7-6 5 4 6-8 6 7'/%3E%3C/svg%3E") center / contain no-repeat;
}
@media (prefers-reduced-motion:no-preference) {
  .gallery-viewport :deep(.loading-art)::after {
    content:""; position:absolute; inset:0; background:linear-gradient(110deg,transparent 16%,#ffffff16 48%,transparent 82%);
    animation:gallery-glint 1.5s ease-in-out infinite;
  }
  @keyframes gallery-glint { from { transform:translateX(-100%); } to { transform:translateX(100%); } }
}
</style>
