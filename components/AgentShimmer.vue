<script setup lang="ts">
defineProps<{ width?:string, height?:string, radius?:string }>()
</script>

<template>
  <span class="agent-shimmer" aria-hidden="true" :style="{width,height,borderRadius:radius}" />
</template>

<style scoped>
.agent-shimmer {
  display:block; width:100%; height:10px; max-width:100%; flex:none; position:relative;
  border-radius:6px; overflow:hidden; background:rgba(194,187,224,.115);
}
.agent-shimmer::after {
  content:""; position:absolute; inset:0;
  background:linear-gradient(105deg,transparent 6%,rgba(214,201,255,.07) 32%,rgba(255,237,226,.16) 50%,rgba(214,201,255,.07) 68%,transparent 94%);
  animation:agent-sweep 1.65s ease-in-out infinite;
}
@keyframes agent-sweep {
  from { transform:translateX(-100%); }
  85%,to { transform:translateX(100%); }
}
@media(prefers-reduced-motion:reduce) { .agent-shimmer::after { animation:none; background:none; } }
</style>
