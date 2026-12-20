<script setup lang="ts">
import { itemKey, type BrowseItem } from '~/shared/utils/browse'
import { sourceOrder } from '~/shared/utils/tachiyomi'

const props = defineProps<{ items: BrowseItem[], searching: boolean, pinned: string[], last: string }>()
const emit = defineEmits<{ settings: [item: BrowseItem], pin: [id: string], reset: [] }>()
const groups = computed(() => {
  const items = [...props.items].sort(sourceOrder)
  if (props.searching) return [{ name: 'Results', rows: items }]
  const pins = new Set(props.pinned)
  const last = items.filter(s => s.id === props.last)
  const pinned = items.filter(s => pins.has(s.id))
  // The complete list always keeps same-name providers next to one another.
  return [
    { name: 'Last used', rows: last },
    { name: 'Pinned', rows: pinned },
    { name: 'All sources', rows: items }
  ].filter(group => group.rows.length)
})

const queued = new Set<Element>()
const sources = new WeakMap<Element, BrowseItem>()
let observer: IntersectionObserver | undefined
let loading = 0
function warmVisible() {
  while (loading < 2 && queued.size) {
    const el = queued.values().next().value!
    queued.delete(el)
    const item = sources.get(el)
    if (!item || item.bridge || item.builtIn || props.searching) continue
    const request = prepareCatalog(item)
    if (!request) continue
    loading++
    void request.catch(() => {}).finally(() => { loading--; warmVisible() })
  }
}
const vWarm = {
  mounted(row: Element, binding: { value: BrowseItem }) {
    if (binding.value.bridge || binding.value.builtIn) return
    sources.set(row, binding.value)
    observer ||= new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) queued.add(entry.target)
        else queued.delete(entry.target)
      }
      warmVisible()
    })
    observer.observe(row)
  },
  unmounted(row: Element) { observer?.unobserve(row); queued.delete(row) }
}
onBeforeUnmount(() => { observer?.disconnect(); queued.clear() })
</script>
<template>
  <div id="installed-sources">
    <section v-for="group in groups" :key="group.name" class="browse-group" :aria-label="group.name">
      <h2 class="browse-heading">{{ group.name }} <span v-if="group.rows.length > 1" class="browse-count">{{ group.rows.length }}</span></h2>
      <div class="browse-rows">
        <div v-for="item in group.rows" :key="itemKey(item)" class="browse-row">
          <NuxtLink v-warm="item" class="browse-main" :to="'/sources/' + item.id + (item.mediaType === 'REELS' ? '/explore' : '')" @pointerdown="prepareCatalog(item)?.catch(() => {})">
            <BrowseSymbol :item="item" /><BrowseLabel :item="item" />
          </NuxtLink>
          <button class="row-tool" :class="{ pinned: pinned.includes(item.id) }" :aria-pressed="pinned.includes(item.id)"
            :aria-label="(pinned.includes(item.id) ? 'Unpin ' : 'Pin ') + item.name + ' · ' + item.repoBadge" @click="emit('pin', item.id)"><ActionIcon name="pin" :hint="!pinned.includes(item.id)" /></button>
          <NuxtLink v-if="item.configurable && !item.bridge && !item.builtIn" class="row-tool" :aria-label="item.name + ' · ' + item.repoBadge + ' settings'"
            :to="{ path:'/extension-settings', query:{ source:item.id, from:'sources' } }"><ActionIcon name="settings" /></NuxtLink>
          <button v-else class="row-tool" :aria-label="item.name + ' · ' + item.repoBadge + ' details'" aria-haspopup="dialog" @click="emit('settings', item)">
            <ActionIcon :name="item.configurable ? 'settings' : 'info'" />
          </button>
        </div>
      </div>
    </section>
    <div v-if="!items.length" class="browse-empty">
      <h2>No matching sources</h2><button class="browse-link" @click="emit('reset')">Clear filters</button>
    </div>
    <NuxtLink class="browse-footer" to="/extensions"><ActionIcon name="plus" /> Find more sources</NuxtLink>
  </div>
</template>
