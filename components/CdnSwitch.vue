<script setup lang="ts">
const { data: settings, saving, message, change } = useBaiduSettings()
</script>
<template>
  <div class="relative">
    <label class="flex items-center gap-2 text-sm font-semibold" title="Serve downloads directly from Baidu">
      <span>CDN</span><input type="checkbox" role="switch" aria-label="Baidu CDN" :checked="settings?.cdn" :disabled="!settings || !!saving" @change="change('cdn', $event)" />
    </label>
    <p v-if="message" role="alert" class="absolute right-0 top-full z-50 w-52 rounded-lg border border-white/20 bg-[#24251f] p-3 text-sm">{{ message }}</p>
  </div>
</template>
