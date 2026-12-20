<script setup lang="ts">
defineProps<{ bucket: string }>()
const { data, error, refresh, status } = useFetch('/api/settings/cloud/r2-usage', { server: false, key: 'owner-r2-remote-usage', dedupe: 'defer' })

const size = (n: number) => n >= 1e12 ? (n / 1e12).toFixed(2) + ' TB'
  : n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB'
    : n >= 1e3 ? (n / 1e3).toFixed(1) + ' KB' : n + ' B'
let last = Date.now()
useVisiblePolling(async () => {
  if (status.value === 'pending' || Date.now() - last < (data.value?.checking ? 3500 : 65000)) return
  last = Date.now()
  await refresh()
}, 4000)
</script>

<template>
  <div class="remote-usage" role="group" aria-label="Cloudflare R2 bucket usage">
    <template v-if="data?.bucket === bucket && data?.usage">
      <strong class="figures" :title="'Last checked ' + new Date(data.usage.checkedAt).toLocaleString()">
        {{ size(data.usage.bytes) }}
      </strong>
      <small v-if="data.stale || data.unavailable || error" class="usage-stale">Last known usage</small>
    </template>
    <small v-else-if="error || data?.unavailable">Size unavailable</small>
    <small v-else role="status">Checking size…</small>
  </div>
</template>

<style scoped>
.remote-usage { display:flex; flex-wrap:wrap; align-items:baseline; gap:.4rem; color:var(--text); margin-block:.4rem .65rem; }
.remote-usage .figures { font-size:1rem; font-variant-numeric:tabular-nums; }
.remote-usage small { color:var(--muted); font-size:.78rem; }
.remote-usage .usage-stale { color:var(--accent); }
</style>
