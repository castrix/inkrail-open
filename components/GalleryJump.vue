<script setup lang="ts">
const props = defineProps<{ pages: {position:number}[], current: number, archive: boolean }>()
const emit = defineEmits<{ jump: [index: number] }>()
const unit = computed(() => props.archive ? 'file' : 'page')
const end = computed(() => props.pages.length - 1)
const field = ref<HTMLInputElement>()
const draft = ref<string>()
const pending = ref<number>()
const shown = computed(() => Math.min(pending.value ?? props.current, end.value))
const number = computed(() => props.pages[shown.value]?.position ?? shown.value + 1)
const label = computed(() => props.archive ? 'File' : 'Page')
// Cloud Bin can contain just a subset of the source pages. Keep the original
// numbers for direct jumps without implying that the last number is the count.
const sparse = computed(() => props.archive && props.pages.some((page, index) => page.position !== index + 1))
const rangeLabel = computed(() => sparse.value
  ? `${label.value} ${number.value} (${shown.value + 1} of ${props.pages.length})`
  : `${label.value} ${number.value} of ${props.pages.length}`)
const invalid = ref(false)

function jump(index: number) {
  pending.value = undefined
  invalid.value = false
  field.value?.blur()
  draft.value = undefined
  emit('jump', index)
}
function submit() {
  const position = Number(draft.value ?? number.value)
  const index = props.pages.findIndex(page => page.position === position)
  if (index < 0) {
    invalid.value = true
    field.value?.focus()
    field.value?.select()
    return
  }
  jump(index)
}
function edit() {
  draft.value = String(number.value)
  requestAnimationFrame(() => field.value?.select())
}
function reset(event: FocusEvent) {
  if ((event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) return
  draft.value = undefined
  invalid.value = false
}
</script>

<template>
  <div class="gallery-jump" role="group" :aria-label="label + ' navigation'">
    <button class="jump-first" type="button" :aria-label="'Jump to first ' + unit" :title="'First ' + unit" @click="jump(0)">
      <ActionIcon name="first" />
    </button>
    <input type="range" :min="0" :max="end" :value="shown" :style="{ '--fill': 100 * shown / end + '%' }"
      :aria-label="'Browse ' + unit + 's'" :aria-valuetext="rangeLabel"
      @input="pending = ($event.target as HTMLInputElement).valueAsNumber"
      @change="jump(($event.target as HTMLInputElement).valueAsNumber)" @pointercancel="pending = undefined" />
    <form class="jump-number" :class="{ invalid }" @submit.prevent="submit" @focusout="reset">
      <span v-if="sparse" class="text-sm text-muted" aria-hidden="true">#</span>
      <input ref="field" type="text" inputmode="numeric" enterkeyhint="go" autocomplete="off" maxlength="8"
        :value="draft ?? number" :aria-label="'Jump to ' + unit" :aria-invalid="invalid" :style="{ width: Math.max(3, String(pages.length).length, String(draft ?? number).length) + 'ch' }"
        @input="draft = ($event.target as HTMLInputElement).value; invalid = false"
        @focus="edit" @keydown.esc.prevent="field?.blur()" />
      <span v-if="draft === undefined && !sparse" class="total" @click="field?.focus()">/ {{ pages.length }}</span>
      <button v-if="draft !== undefined" type="submit" :aria-label="'Go to ' + unit" @mousedown.prevent>Go</button>
      <span v-if="invalid" role="alert" class="jump-error">{{ sparse ? 'File number unavailable' : 'Enter a ' + unit + ' from 1 to ' + pages.length }}</span>
    </form>
    <button class="jump-last" type="button" :aria-label="'Jump to last ' + unit" :title="'Last ' + unit" @click="jump(end)">
      <ActionIcon name="last" />
    </button>
  </div>
</template>

<style scoped>
.gallery-jump {
  display:flex; align-items:center; position:sticky; top:0; z-index:8;
  background:var(--bg); box-shadow:0 1px var(--line); margin-bottom:12px; height:46px;
  color:var(--accent); font-variant-numeric:tabular-nums;
}
@media(min-width:960px) { .gallery-jump { top:68px; } }
.gallery-jump > button { display:grid; place-items:center; width:44px; height:44px; border-radius:12px; flex:none; font-size:19px; }
.gallery-jump > button:active { background:var(--accent-soft); }
.jump-first { margin-left:-8px; }
.jump-last { margin-right:-8px; }
input[type=range] {
  flex:1; min-width:0; height:44px; cursor:pointer; appearance:none; -webkit-appearance:none;
  margin:0 12px 0 3px; background:transparent; accent-color:var(--accent); touch-action:pan-y;
  --track:linear-gradient(90deg, var(--accent) 0 var(--fill), color-mix(in srgb, var(--muted) 35%, transparent) var(--fill) 100%);
}
input[type=range]::-webkit-slider-runnable-track { height:4px; background:var(--track); border-radius:9px; }
input[type=range]::-moz-range-track { height:4px; background:var(--track); border-radius:9px; }
input[type=range]::-webkit-slider-thumb {
  -webkit-appearance:none; width:16px; height:16px; margin-top:-6px; background:var(--accent); border-radius:50%;
  box-shadow:0 0 0 4px var(--accent-soft),0 1px 4px #0004;
}
input[type=range]::-moz-range-thumb { width:16px; height:16px; border:none; border-radius:50%; background:var(--accent); }
.jump-number { position:relative; display:flex; align-items:center; height:44px; padding:0 9px; }
.jump-number::before { position:absolute; inset:5px 0; border:1px solid var(--line); border-radius:10px; background:var(--panel); content:""; z-index:-1; }
.jump-number:focus-within::before { border-color:var(--accent); }
.jump-number.invalid::before { border-color:#ff9992; }
.jump-number input { height:44px; text-align:center; font-size:16px; font-weight:600; padding:0; color:var(--accent); outline:none; background:none; }
.jump-number .total, .jump-number button { display:grid; align-items:center; height:44px; min-width:38px; padding-left:4px; font-size:13px; }
.jump-number .total { color:var(--muted); cursor:text; }
.jump-number button { color:var(--accent); font-weight:600; }
.jump-error { position:absolute; right:0; top:100%; white-space:nowrap; padding:6px 10px; font-size:13px; border-radius:8px; background:var(--panel); color:#ffb5ad; box-shadow:0 2px 12px #0004; }
</style>
