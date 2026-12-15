<script setup lang="ts">
import type { SpeedMode } from '~/shared/utils/read-comparison'

const route = useRoute()
const mode = computed<SpeedMode>(() => {
  const target = route.query.target
  return target === 'inkrail' || target === 'cdn' ? target : 'compare'
})
useHead({ title: 'Read speed test — Inkrail' })
</script>

<template>
  <NetworkSpeedTest :mode="mode" />
</template>
