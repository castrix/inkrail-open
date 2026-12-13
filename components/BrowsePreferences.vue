<script setup lang="ts">
import { computed, ref } from 'vue'
type Field = { position: number, type: string, title: string, secret: boolean, disabled: boolean,
  entries: { value: string, label: string }[], value: string | string[] | boolean }
const invalidateCatalogs = useInvalidateCatalogs()
const props = defineProps<{ source: string }>()
const fields = ref<Field[]>([])
const draft = ref<Record<number, any>>({})
const busy = ref(false), loading = ref(true), problem = ref(''), message = ref('')
async function fetchFields() {
  loading.value = true
  problem.value = ''
  try {
    const prefs = await $fetch<Field[]>('/api/extensions/tachiyomi/preferences', { query: { source: props.source }, retry: 0 })
    fields.value = prefs
    draft.value = Object.fromEntries(prefs.map(f => [f.position, Array.isArray(f.value) ? f.value.slice() : f.value]))
  } catch { problem.value = 'Could not load source settings.' }
  finally { loading.value = false }
}
onMounted(fetchFields)
const changes = computed(() => fields.value.filter(f => !f.disabled &&
  JSON.stringify(draft.value[f.position]) !== JSON.stringify(f.value) && (!f.secret || draft.value[f.position])))
async function save() {
  if (busy.value) return
  busy.value = true
  problem.value = message.value = ''
  try {
    for (const field of changes.value) {
      const value = draft.value[field.position]
      await $fetch('/api/extensions/tachiyomi/preferences', { method: 'POST', body: {
        source: props.source, position: field.position, value: Array.isArray(value) ? JSON.stringify(value) : String(value)
      } })
    }
    invalidateCatalogs()
    await fetchFields()
    if (!problem.value) message.value = 'Settings saved.'
  } catch { problem.value = 'Some settings could not be saved. Reload to check current values.' }
  finally { busy.value = false }
}
</script>

<template>
  <form @submit.prevent="save">
    <LoadingSkeleton v-if="loading && !fields.length" variant="settings" label="Loading preferences" :count="4" />
    <p v-else-if="!fields.length && !problem" class="browse-note">No configurable preferences for this source.</p>
    <fieldset :disabled="busy || loading" class="browse-prefs">
      <template v-for="field in fields" :key="field.position">
        <label v-if="typeof field.value === 'boolean'" class="language-row">
          <span>{{ field.title }}</span><input v-model="draft[field.position]" :disabled="field.disabled" type="checkbox" role="switch" />
        </label>
        <fieldset v-else-if="field.type === 'MultiSelectListPreference'" :disabled="field.disabled">
          <legend>{{ field.title }}</legend>
          <label v-for="item in field.entries" :key="item.value" class="language-row">
            <span>{{ item.label }}</span><input v-model="draft[field.position]" :value="item.value" type="checkbox" role="switch" />
          </label>
        </fieldset>
        <label v-else-if="field.entries.length" class="grid gap-2">{{ field.title }}
          <select v-model="draft[field.position]" class="field" :disabled="field.disabled">
            <option v-for="item in field.entries" :key="item.value" :value="item.value">{{ item.label }}</option>
          </select>
        </label>
        <label v-else-if="field.type === 'EditTextPreference'" class="grid gap-2">{{ field.title }}
          <input v-model="draft[field.position]" :type="field.secret ? 'password' : 'text'" :disabled="field.disabled"
            maxlength="4000" autocomplete="off" class="field" :placeholder="field.secret ? 'Leave blank to keep' : ''" />
        </label>
      </template>
    </fieldset>
    <p v-if="problem" role="alert" class="browse-note">{{ problem }} <button type="button" class="browse-link" @click="fetchFields">Reload</button></p>
    <p v-else-if="message" role="status" class="browse-note">{{ message }}</p>
    <button v-if="fields.length" class="btn btn-primary mt-3 w-full" :disabled="busy || loading || !changes.length">{{ busy ? 'Saving…' : 'Save settings' }}</button>
  </form>
</template>
