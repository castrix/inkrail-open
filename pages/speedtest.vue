<script setup lang="ts">
const route = useRoute()
const local = computed(() => route.query.target === 'inkrail')
useHead({ title: () => (local.value ? 'Inkrail server' : 'Baidu download') + ' speed test — Inkrail' })
</script>

<template>
  <div>
    <nav class="mx-auto flex w-fit gap-1 rounded-2xl bg-white/5 p-1 mt-5" aria-label="Speed test destination">
      <NuxtLink to="/speedtest" class="inline-flex min-h-11 items-center rounded-xl px-4 py-2 text-sm" :aria-current="local ? undefined : 'page'" :class="!local ? 'bg-gold/10 text-gold' : 'text-muted'">Baidu Netdisk</NuxtLink>
      <NuxtLink to="/speedtest?target=inkrail" class="inline-flex min-h-11 items-center rounded-xl px-4 py-2 text-sm" :aria-current="local ? 'page' : undefined" :class="local ? 'bg-gold/10 text-gold' : 'text-muted'">Inkrail server</NuxtLink>
    </nav>
    <NetworkSpeedTest :key="local ? 'inkrail' : 'baidu'" :inkrail="local" />
  </div>
</template>
