<script setup lang="ts">
definePageMeta({ layout: false })
const slug = String(useRoute().params.slug)
</script>
<template>
  <ReelViewer :key="slug" :slug="slug" />
</template>
