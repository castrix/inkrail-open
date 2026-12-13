<script setup lang="ts">
import { computed, ref } from 'vue'
import { languageOptions } from '~/shared/utils/browse'
const props = defineProps<{ languages: string[], selected: string[], pending: boolean }>()
const emit = defineEmits<{ close: [], apply: [languages: string[]] }>()
const choices = computed(() => languageOptions([...props.languages, ...props.selected, 'all']))
const query = ref('')
const visible = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q ? choices.value.filter(row => [row.native, row.label, row.id,
    ...(row.id === 'zh' ? ['Simplified Chinese', 'Traditional Chinese', '简体中文', '繁體中文', 'zh-Hant', 'zh-Hans'] : [])
  ].some(text => text.toLowerCase().includes(q))) : choices.value
})
const draft = ref([...props.selected])
const allIds = computed(() => choices.value.map(row => row.id))
const all = computed(() => allIds.value.every(id => draft.value.includes(id)))
const initial = ref(!props.selected.length)
watch(allIds, (ids: string[]) => { if (initial.value) draft.value = ids.slice() }, { immediate: true })
function chooseAll() {
  initial.value = false
  draft.value = all.value ? [] : [...allIds.value]
}
</script>
<template>
  <AppDialog class="browse-dialog language-dialog" title="Languages" @close="emit('close')">
    <label v-if="choices.length > 10" class="search-box"><ActionIcon name="search" /><input v-model="query" class="field" type="search" aria-label="Find language" placeholder="Find language" /></label>
    <div class="language-bar">
      <span>{{ all ? 'All languages' : draft.length + ' selected' }}</span>
      <button class="browse-link" @click="chooseAll">{{ all ? 'Clear all' : 'Select all' }}</button>
    </div>
    <div class="language-scroll">
      <LoadingSkeleton v-if="pending && choices.length < 6" variant="settings" label="Loading languages" :count="6" />
      <label v-else v-for="row in visible" :key="row.id" class="language-row">
        <span><strong :lang="row.id === 'all' ? 'en' : row.id" dir="auto">{{ row.native }}</strong><small>{{ row.label }}{{ row.id === 'zh' ? ' · Simplified & Traditional' : '' }}</small></span>
        <input v-model="draft" :aria-label="row.label" :value="row.id" type="checkbox" role="switch" @change="initial = false" />
      </label>
      <p v-if="!visible.length" class="browse-note">No matching languages</p>
    </div>
    <div class="dialog-actions">
      <button class="browse-link" @click="emit('close')">Cancel</button>
      <button class="browse-link" :disabled="!draft.length || pending" @click="emit('apply', all ? [] : draft)">Apply</button>
    </div>
  </AppDialog>
</template>
