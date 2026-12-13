<script setup lang="ts">
const navigating = useState('page-navigation', () => false)
if (import.meta.client) {
  const stop = useNuxtApp().hook('page:loading:end', () => { navigating.value = false })
  onBeforeUnmount(stop)
}
</script>
<template>
  <NuxtLoadingIndicator v-show="navigating" aria-hidden="true" color="#ffab89" :height="3" :throttle="100" />
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
