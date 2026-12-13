<script setup lang="ts">
const route = useRoute()
</script>
<template>
  <BookIndex :key="String(route.params.source) + ':' + route.params.id" :site="String(route.params.source)" :book-id="String(route.params.id)" />
</template>
