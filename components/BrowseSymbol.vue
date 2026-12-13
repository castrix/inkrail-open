<script setup lang="ts">
import type { BrowseItem } from '~/shared/utils/browse'
const props = defineProps<{ item: Pick<BrowseItem, 'id' | 'name' | 'icon' | 'iconUrl' | 'builtIn'> }>()
const failed = ref(false)
watch(() => props.item.iconUrl, () => { failed.value = false })
const shade = computed(() => {
  const colors: Record<string, string> = { mangadex: '#c7502d', twkan: '#a03d45', novelping: '#346aa5', archive: '#765fa8' }
  const hue = [...props.item.id].reduce((a, x) => a * 17 % 360 + x.charCodeAt(0), 17) % 360
  return colors[props.item.id] || 'hsl(' + hue + ' 45% 37%)'
})
</script>
<template>
  <span class="browse-symbol" aria-hidden="true" :style="{ '--brand': shade }">
    <img v-if="item.iconUrl && !failed" :src="item.iconUrl" loading="lazy" referrerpolicy="no-referrer" width="40" height="40" alt="" @error="failed = true" />
    <svg v-else-if="item.builtIn" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 9h16v11H4zM3 5h18v4H3zM9 13h6" /></svg>
    <svg v-else-if="item.id === 'novelping'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M3 4h5l4 3 4-3h5v15h-5l-4 2-4-2H3zM12 7v14M5 9l4 1M5 12l4 1M15 10l4-1M15 13l4-1" /></svg>
    <b v-else :class="{ single: (item.icon || '').length === 1 }">{{ item.id === 'twkan' ? '文' : item.icon || item.name.slice(0, 2) }}</b>
  </span>
</template>
<style scoped>
.browse-symbol { position:relative; display:grid; place-items:center; flex:none; width:40px; height:40px; border-radius:10px; overflow:hidden; color:white; background:linear-gradient(150deg,#ffffff29,#0002),var(--brand); box-shadow:inset 0 0 0 1px #fff2,0 2px 3px #0001; }
.browse-symbol b { font:bold 17px/1 system-ui,sans-serif; letter-spacing:-.065em; }
.browse-symbol .single { font:700 24px/1 var(--display); }
.browse-symbol svg { width:26px; height:26px; }
.browse-symbol img { width:100%; height:100%; object-fit:contain; background:var(--panel); }
</style>
