<script setup lang="ts">
import { validTimezone } from '~/shared/utils/scheduler'

const props = defineProps<{
  novelId: string
  media: 'NOVEL' | 'MANGA'
  schedule?: { id: string; enabled: boolean } | null
  disabled?: boolean
  bookTitle?: string
  translation?: boolean
}>()
const emit = defineEmits<{ notice: [message: string]; scheduled: [] }>()
const pending = ref(false)
const created = ref<{ id: string; enabled: boolean } | null>(null)
const current = computed(() => props.schedule || created.value)
const section = computed(() => syncSections.find(item => item.media === props.media)!.path)

const configuring = ref(false)
const time = ref('06:00')
const timezone = ref('')
const translate = ref(false)
const error = ref('')
let launchFromTap: (() => void) | undefined

function start(event: MouseEvent) {
  timezone.value = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jakarta'
  if (props.media === 'MANGA') return scheduleDaily(event)
  launchFromTap = undefined
  time.value = '06:00'
  translate.value = !!props.translation
  error.value = ''
  configuring.value = true
}

async function scheduleDaily(event: MouseEvent | SubmitEvent) {
  if (pending.value || props.disabled || current.value) return
  const launch = launchFromTap ?? prepareFlight('more', event)
  launchFromTap = undefined
  const zone = timezone.value.trim()
  if (!validTimezone(zone)) {
    error.value = 'Choose a time zone such as Asia/Jakarta.'
    return
  }
  error.value = ''
  pending.value = true
  emit('notice', '')
  try {
    const result = await $fetch('/api/schedules', {
      method: 'POST',
      body: {
        novelId: props.novelId, timezone: zone,
        ...(props.media === 'NOVEL' ? { localTime: time.value, translateAfterDownload: translate.value } : {})
      }
    })
    created.value = result
    configuring.value = false
    await nextTick()
    launch()
    emit('scheduled')
    const firstRun = new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium', timeStyle: 'short', timeZone: result.timezone
    }).format(new Date(result.nextRunAt))
    emit('notice', 'Daily sync scheduled. First run ' + firstRun + '.')
  } catch (cause: any) {
    const message = cause.data?.statusMessage || 'Could not schedule daily sync.'
    if (configuring.value) error.value = message
    else emit('notice', message)
  } finally { pending.value = false }
}
</script>

<template>
  <NuxtLink v-if="current" :to="section + '#sync-' + current.id" class="btn btn-quiet"
    :aria-label="current.enabled ? 'Daily sync scheduled' : 'Daily sync paused'" @click.capture="linkFlight('more', $event)">
    <ActionIcon :name="current.enabled ? 'check' : 'waiting'" /> {{ current.enabled ? 'Daily sync' : 'Paused' }}
  </NuxtLink>
  <button v-else type="button" class="btn btn-quiet" :disabled="pending || disabled" :aria-busy="pending"
    aria-label="Schedule daily sync" :aria-haspopup="media === 'NOVEL' ? 'dialog' : undefined" @click="start">
    <ActionIcon name="calendar" /> {{ pending ? 'Saving…' : 'Daily sync' }}
  </button>
  <Teleport v-if="configuring" to=".room-framed">
    <AppDialog title="Daily sync" class="schedule-dialog" @close="!pending && (configuring = false)">
      <form class="schedule-create" @submit.prevent="scheduleDaily">
        <h3 v-if="bookTitle">{{ bookTitle }}</h3>
        <DailySyncFields v-model:time="time" v-model:timezone="timezone" v-model:translate="translate"
          novel :available="!!translation" :disabled="pending" />
        <p>The first check runs tomorrow. Existing chapters stay unchanged.</p>
        <p v-if="error" role="alert">{{ error }}</p>
        <div class="schedule-actions">
          <button type="button" class="btn btn-quiet" :disabled="pending" @click="configuring = false">Cancel</button>
          <button type="submit" class="btn btn-primary" :disabled="pending" :aria-busy="pending"
            @click="launchFromTap = prepareFlight('more', $event)">
            <ActionIcon name="calendar" />{{ pending ? 'Saving…' : 'Schedule' }}
          </button>
        </div>
      </form>
    </AppDialog>
  </Teleport>
</template>

<style scoped>
.schedule-create h3 { font-weight:650; line-height:1.35; overflow-wrap:anywhere; }
.schedule-create p { color:var(--muted); font-size:.8125rem; line-height:1.5; margin-top:10px; }
.schedule-create [role=alert] { color:#ffab9c; }
.schedule-actions { display:flex; gap:10px; justify-content:flex-end; flex-wrap:wrap; margin-top:18px; }
.schedule-actions .btn { min-height:44px; }
@media (min-width:640px) and (max-height:500px) {
  .schedule-dialog :deep(section) { padding-block:12px; }
  .schedule-dialog :deep(.dialog-heading) { margin-bottom:8px; }
  .schedule-actions { margin-top:10px; }
}
</style>
