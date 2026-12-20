<script setup lang="ts">
defineProps<{ entry: { deleteAt: number; deleting: number; failed: number; count: number }; compact?: boolean }>()
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
</script>

<template>
  <p class="bin-time" :class="{ warning: entry.failed || entry.deleting }">
    <ActionIcon :name="entry.failed && !entry.deleting ? 'retry' : 'clock'" />
    <span v-if="entry.deleting">Deletion queued · {{ entry.deleting.toLocaleString() }}</span>
    <span v-else-if="entry.failed">{{ entry.failed.toLocaleString() }} to retry</span>
    <span v-else-if="entry.deleteAt">
      <span :class="{ 'sr-only': compact }">{{ entry.count > 1 ? 'Next deletion' : 'Deletes' }}{{ ' ' }}</span>
      <time :datetime="new Date(entry.deleteAt).toISOString()" :title="new Date(entry.deleteAt).toLocaleString()">{{ date.format(entry.deleteAt) }}</time>
    </span>
  </p>
</template>

<style scoped>
.bin-time { display:flex; align-items:baseline; gap:5px; font-size:inherit; line-height:1.4; color:var(--muted); font-variant-numeric:tabular-nums; }
.bin-time svg { align-self:flex-start; flex:none; font-size:1.15em; margin-top:.12em; }
.bin-time.warning { color:var(--accent); }
</style>
