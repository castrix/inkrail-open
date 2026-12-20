<script setup lang="ts">
defineProps<{
  download?: string
  remove?: string
  keep?: string
  disabled?: boolean
  removeDisabled?: boolean
  queued?: boolean
  queueLabel?: string
  preparing?: boolean
  recheck?: boolean
  deferIcon?: boolean
  job?: 'paused' | 'busy'
}>()
defineEmits<{ download: [event: MouseEvent]; remove: []; keep: [] }>()
</script>

<template>
  <span class="download-actions">
    <NuxtLink v-if="job" class="download-target queued" to="/admin"
      :aria-label="job === 'paused' ? 'Paused, open workspace' : 'Downloading, open workspace'"
      :title="job === 'paused' ? 'Paused' : 'Downloading'"><ActionIcon name="waiting" /></NuxtLink>
    <template v-else>
      <button v-if="remove" type="button" class="download-target remove" :aria-label="remove" :title="remove"
        :disabled="disabled || removeDisabled" @click="$emit('remove')"><ActionIcon v-if="!deferIcon" name="remove" /></button>
      <button v-if="keep" type="button" class="download-target save" :aria-label="keep" :title="keep"
        :disabled="disabled" @click="$emit('keep')"><ActionIcon v-if="!deferIcon" name="restore" /></button>
      <button v-if="download" type="button" class="download-target"
        :class="[recheck ? 'text-muted' : 'save', { queued: queued || preparing }]" :aria-busy="preparing || undefined"
        :aria-label="preparing ? 'Preparing · ' + download : queued ? (queueLabel || 'Queued') + ' · ' + download : download"
        :title="preparing ? 'Preparing' : queued ? (queueLabel || 'Queued') : download"
        :disabled="disabled || queued || preparing" @click="$emit('download', $event)">
        <!-- The idle scheduler already skips disabled buttons. Keep its SVG mounted
             while another row is saving instead of rebuilding every icon twice. -->
        <ActionIcon v-if="!deferIcon" :name="queued || preparing ? 'waiting' : recheck ? 'retry' : 'download'" :hint="!queued && !preparing && !recheck" />
      </button>
    </template>
  </span>
</template>

<style scoped>
.download-actions { display:inline-flex; gap:0; align-items:center; flex-shrink:0; vertical-align:middle; }
.download-target { display:inline-grid; width:44px; height:44px; place-items:center; border-radius:12px; line-height:1; font-size:20px; }
.download-target.save { color:#80ebc6; }
.download-target.save > svg { stroke-width:2.1; }
.download-target.remove { color:#ff9e98; font-size:18px; }
.download-target.queued { color:#efc28b; font-size:18px; }
.download-target:disabled:not(.queued) { opacity:.5; }
.download-target:active { background:#ffffff0c; }
@media (prefers-reduced-motion:no-preference) {
  .download-target[aria-busy=true] { position:relative; }
  .download-target[aria-busy=true]::after {
    content:''; position:absolute; inset:7px; border-radius:50%; border:2px solid transparent;
    border-top-color:currentColor; border-right-color:currentColor;
    animation:request-spin .72s linear infinite;
  }
  @keyframes request-spin { to { transform:rotate(360deg); } }
  .download-target.save:enabled > svg { transition:transform 140ms cubic-bezier(.2,.8,.2,1); }
  .download-target.save:enabled:active > svg { transform:scale(.93); }
}
@media (hover:hover) and (pointer:fine) {
  .download-target.save:hover { background:#80ebc617; }
  .download-target.remove:hover { background:#ff9e9817; }
}
</style>
