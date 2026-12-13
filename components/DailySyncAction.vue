<script setup lang="ts">
const props = defineProps<{
  novelId: string
  media: 'NOVEL' | 'MANGA'
  schedule?: { id: string; enabled: boolean } | null
  disabled?: boolean
}>()
const emit = defineEmits<{ notice: [message: string]; scheduled: [] }>()
const pending = ref(false)
const created = ref<{ id: string; enabled: boolean } | null>(null)
const current = computed(() => props.schedule || created.value)
const section = computed(() => syncSections.find(item => item.media === props.media)!.path)

async function scheduleDaily(event: MouseEvent) {
  if (pending.value || props.disabled || current.value) return
  const launch = prepareFlight('more', event)
  pending.value = true
  emit('notice', '')
  try {
    const result = await $fetch('/api/schedules', {
      method: 'POST',
      body: { novelId: props.novelId, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }
    })
    created.value = result
    launch()
    emit('scheduled')
    const firstRun = new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium', timeStyle: 'short', timeZone: result.timezone
    }).format(new Date(result.nextRunAt))
    emit('notice', 'Daily sync scheduled. First run ' + firstRun + '.')
  } catch (cause: any) {
    emit('notice', cause.data?.statusMessage || 'Could not schedule daily sync.')
  } finally { pending.value = false }
}
</script>

<template>
  <NuxtLink v-if="current" :to="section + '#sync-' + current.id" class="btn btn-quiet"
    :aria-label="current.enabled ? 'Daily sync scheduled' : 'Daily sync paused'" @click.capture="linkFlight('more', $event)">
    <ActionIcon :name="current.enabled ? 'check' : 'waiting'" /> {{ current.enabled ? 'Daily sync' : 'Paused' }}
  </NuxtLink>
  <button v-else type="button" class="btn btn-quiet" :disabled="pending || disabled" :aria-busy="pending"
    aria-label="Schedule daily sync" @click="scheduleDaily">
    <ActionIcon name="calendar" /> {{ pending ? 'Saving…' : 'Daily sync' }}
  </button>
</template>
