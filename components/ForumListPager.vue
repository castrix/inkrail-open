<script setup lang="ts">
defineProps<{ page: number; next: boolean; busy: boolean; loading: boolean; compact?: boolean }>()
const emit = defineEmits<{ turn: [step: -1 | 1] }>()
</script>

<template>
  <nav class="thread-pager" :class="{ compact }" :aria-label="compact ? 'Thread pages' : 'Thread pages at end of list'">
    <button type="button" aria-label="Previous page" :disabled="busy || page === 1" @click="emit('turn', -1)">
      <ActionIcon name="back" /><span v-if="!compact">Previous</span>
    </button>
    <span :role="compact ? 'status' : undefined" aria-atomic="true">{{ loading ? 'Loading…' : 'Page ' + page }}</span>
    <button type="button" aria-label="Next page" :disabled="busy || !next" @click="emit('turn', 1)">
      <span v-if="!compact">Next</span><ActionIcon name="next" />
    </button>
  </nav>
</template>

<style scoped>
.thread-pager { display:flex; gap:.4rem; align-items:center; justify-content:space-between; margin-top:.65rem; padding-top:.7rem; border-top:1px solid var(--line); font-size:.83rem; }
.thread-pager button { display:inline-flex; gap:.25rem; align-items:center; justify-content:center; min-height:44px; min-width:44px; flex:1; border-radius:.8rem; background:var(--panel); color:var(--accent); font-weight:620; touch-action:manipulation; }
.thread-pager button:disabled { color:var(--muted); opacity:.43; }
.thread-pager button:enabled:active { background:var(--accent-soft); }
.thread-pager svg { width:17px; height:17px; }
.thread-pager > span { width:5rem; text-align:center; color:var(--muted); font-variant-numeric:tabular-nums; white-space:nowrap; }
.thread-pager.compact { margin:0 0 0 -8px; padding:0; border:0; gap:0; font-size:.8rem; }
.compact button { flex:none; background:transparent; }
.compact svg { width:19px; height:19px; }
.compact > span { width:auto; min-width:3.35rem; color:var(--text); font-weight:620; }
</style>
