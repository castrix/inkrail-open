<script setup lang="ts">
const props = defineProps<{ src: string }>()
const emit = defineEmits<{ error: [event: Event] }>()
const { actual, tryLocal } = useCloudImage(() => props.src)
function failed(event: Event) {
  if (!tryLocal()) emit('error', event)
}
</script>
<template><img v-if="actual" :src="actual" @error="failed" decoding="async" referrerpolicy="no-referrer" /></template>
