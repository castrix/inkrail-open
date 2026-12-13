<script setup lang="ts">
const message = defineModel<string>({ required: true })
watch(message, (next: string, _previous: string | undefined, onCleanup: (cleanup: () => void) => void) => {
  if (!next || !import.meta.client) return
  const timer = window.setTimeout(() => { message.value = '' }, next.length > 70 ? 8000 : 4800)
  onCleanup(() => window.clearTimeout(timer))
}, { immediate: true })
</script>

<template>
  <div class="title-notice" role="status" aria-live="polite" aria-atomic="true">
    <p v-if="message" :key="message">{{ message }}</p>
  </div>
</template>

<style scoped>
.title-notice {
  position:fixed; z-index:45; inset:auto 12px calc(60px + env(safe-area-inset-bottom,0px));
  margin:auto; width:fit-content; max-width:min(26rem,calc(100% - 24px)); pointer-events:none;
}
.title-notice p {
  border-radius:14px; padding:10px 14px; color:#ffe2d6; border:1px solid #ffb4944f;
  background:#302630f7; box-shadow:0 5px 20px #0005; font-size:.85rem; line-height:1.4; text-align:center;
}
@media(min-width:960px) { .title-notice { bottom:24px; left:calc(var(--rail) + 12px); } }
@media(prefers-reduced-motion:no-preference) {
  .title-notice p { animation:show-notice 180ms cubic-bezier(.23,1,.32,1); }
  @keyframes show-notice { from { opacity:0; transform:translateY(6px); } }
}
</style>
