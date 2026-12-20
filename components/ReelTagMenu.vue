<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{
  tag: string; anchor: HTMLElement; selected: boolean; blocked: boolean; busy: boolean; error: string
}>()
const emit = defineEmits<{ close: []; toggle: []; search: []; block: [] }>()
const menu = ref<HTMLDialogElement>()

function place() {
  const el = menu.value
  if (!el) return
  const view = window.visualViewport
  const left = (view?.offsetLeft ?? 0) + 9
  const top = (view?.offsetTop ?? 0) + 9
  const width = (view?.width ?? innerWidth) - 18
  const height = (view?.height ?? innerHeight) - 18
  el.style.maxWidth = width + 'px'
  el.style.setProperty('--space', height + 'px')
  const tag = props.anchor.getBoundingClientRect()
  const center = tag.left + tag.width / 2
  const x = Math.max(left, Math.min(left + width - el.offsetWidth, center - el.offsetWidth / 2))
  const above = tag.top - el.offsetHeight - 9
  const below = tag.bottom + 9
  const up = above >= top || below + el.offsetHeight > top + height && tag.top > top + height / 2
  el.style.left = x + 'px'
  el.style.top = Math.max(top, Math.min(top + height - el.offsetHeight, up ? above : below)) + 'px'
  el.style.setProperty('--tip', Math.min(el.offsetWidth - 16, Math.max(16, center - x)) + 'px')
  el.classList.toggle('above', up)
}
let resize: ResizeObserver
onMounted(() => {
  menu.value!.showModal()
  place()
  resize = new ResizeObserver(place)
  resize.observe(menu.value!)
  window.visualViewport?.addEventListener('resize', place)
  window.visualViewport?.addEventListener('scroll', place)
  window.addEventListener('resize', place)
})
onBeforeUnmount(() => {
  resize.disconnect()
  window.visualViewport?.removeEventListener('resize', place)
  window.visualViewport?.removeEventListener('scroll', place)
  window.removeEventListener('resize', place)
  menu.value?.close()
})
</script>

<template>
  <dialog ref="menu" class="tag-menu" aria-label="Tag actions" @cancel.prevent="emit('close')" @click.self="emit('close')">
    <div class="menu-body">
      <strong>#{{ tag }}</strong>
      <button type="button" :disabled="busy" @click="emit('toggle')">
        <ActionIcon :name="selected ? 'clear' : 'plus'" />{{ selected ? 'Remove from search' : 'Add to search' }}
      </button>
      <button type="button" :disabled="busy" @click="emit('search')"><ActionIcon name="search" />Search</button>
      <button type="button" class="block-tag" :disabled="busy" @click="emit('block')">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/>
        </svg>{{ blocked ? 'Unblock' : 'Blacklist' }}
      </button>
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
  </dialog>
</template>

<style scoped>
.tag-menu {
  position:fixed; inset:auto; margin:0; padding:0; width:184px; max-height:none; overflow:visible;
  color:#faf9fb; background:#23222d; border:1px solid #ffffff24; border-radius:13px;
  font-size:13px; line-height:1.2; box-shadow:0 6px 28px #0009;
}
.tag-menu::backdrop { background:#0002; }
.tag-menu::before {
  content:''; position:absolute; top:-6px; left:var(--tip); width:10px; height:10px;
  background:inherit; border:inherit; border-width:1px 0 0 1px; transform:translateX(-50%) rotate(45deg);
}
.tag-menu.above::before { top:auto; bottom:-6px; transform:translateX(-50%) rotate(225deg); }
.menu-body { position:relative; padding:4px; max-height:calc(var(--space,100dvh) - 2px); overflow:auto; overscroll-behavior:contain; }
strong { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; color:var(--accent); padding:6px 8px; }
button { display:flex; width:100%; align-items:center; gap:9px; min-height:36px; padding:0 8px; border-radius:8px; text-align:left; }
button:active,button:focus-visible { background:#ffffff12; }
@media(hover:hover) { button:hover { background:#ffffff0e; } }
button :deep(svg) { width:16px; height:16px; flex:none; }
.block-tag,p { color:#ffaca6; }
p { padding:4px 8px; }
</style>
