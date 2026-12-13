<script setup lang="ts">
const route = useRoute()
</script>
<template>
  <BookIndex :key="String(route.params.slug)" :slug="String(route.params.slug)" />
</template>
