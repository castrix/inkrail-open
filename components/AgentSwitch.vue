<script setup lang="ts">
defineProps<{ modelValue: boolean, label: string, disabled?: boolean, compact?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value:boolean] }>()
</script>

<template>
  <button type="button" role="switch" class="agent-switch" :class="{ compact }" :disabled="disabled"
    :aria-checked="modelValue" :aria-label="label" @click="emit('update:modelValue',!modelValue)">
    <span v-if="!compact">{{ label }}</span>
    <i aria-hidden="true" />
  </button>
</template>

<style scoped>
.agent-switch { display:flex; align-items:center; justify-content:space-between; gap:14px; min-height:44px; width:100%; text-align:left; font:inherit; font-weight:550; color:var(--text); border-radius:10px; }
.agent-switch.compact { width:44px; justify-content:center; }
.agent-switch i { flex:none; display:block; width:43px; height:25px; padding:3px; border-radius:20px; background:#626171; transition:background .14s; }
.agent-switch i::before { content:""; display:block; width:19px; height:19px; border-radius:50%; background:#faf9ff; transition:transform .16s ease-out; }
.agent-switch[aria-checked=true] i { background:var(--accent); }
.agent-switch[aria-checked=true] i::before { transform:translateX(18px); background:var(--ink); }
.agent-switch:disabled { opacity:.6; }
@media (prefers-reduced-motion: reduce) { .agent-switch i,.agent-switch i::before { transition:none; } }
</style>
