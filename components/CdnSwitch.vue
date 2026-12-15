<script setup lang="ts">
const { data: settings, saving, message, change } = useCloudSettings()
const provider = computed(() => settings.value?.provider === 'r2' ? 'Cloudflare R2' : 'Baidu')
</script>
<template>
  <div class="relative">
    <NuxtLink v-if="settings?.mount?.mode === 'stream'" to="/cloud-backup" class="cloud-indicator" :aria-label="'Reading from ' + provider + '. Manage cloud library'">
      <ActionIcon name="cloud" /> CDN
    </NuxtLink>
    <label v-else class="flex items-center gap-2 text-sm font-semibold" :title="'Read downloads from ' + provider">
      <span>CDN</span><input type="checkbox" role="switch" :aria-label="provider + ' CDN'" :checked="settings?.cdn" :disabled="!settings || !!saving || settings.setup?.importing" @change="change('cdn', $event)" />
    </label>
    <p v-if="message" role="alert" class="absolute right-0 top-full z-50 w-52 rounded-lg border border-white/20 bg-[#24251f] p-3 text-sm">{{ message }}</p>
  </div>
</template>

<style scoped>
a.cloud-indicator { display:flex; align-items:center; justify-content:center; gap:6px; width:auto; padding-inline:6px; height:44px; color:var(--accent); font-size:.78rem; font-weight:650; letter-spacing:.03em; }
.cloud-indicator :deep(svg) { width:20px; height:20px; }
</style>
