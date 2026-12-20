<script setup lang="ts">
import type { ArchiveEntry } from '~/shared/utils/archive-collection'
defineProps<{ site?: ArchiveEntry['site'], kind?: ArchiveEntry['kind'] }>()
</script>

<template>
  <span class="archive-mark" :class="site || kind || 'archive'" aria-hidden="true">
    <svg v-if="site === 'x'" viewBox="0 0 24 24" fill="currentColor">
      <path d="M3 3h5.6l5 6.7L19.4 3h2L14.5 11 22 21h-5.6l-5.5-7.4L4.5 21H2.4l7.6-8.7L3 3Zm2.9 1.5 11.3 15H19L7.8 4.5Z" fill-rule="evenodd"/>
    </svg>
    <svg v-else-if="site === 'instagram'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <rect x="3" y="3" width="18" height="18" rx="5.5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.4" cy="6.8" r="1.15" fill="currentColor" stroke="none"/>
    </svg>
    <svg v-else-if="site === 'facebook'" viewBox="0 0 24 24" fill="currentColor">
      <path d="M14.2 22v-9H17l.5-3.5h-3.3V7.3c0-1 .3-1.8 1.8-1.8h1.9V2.3c-.4-.1-1.5-.3-2.9-.3-3 0-5 1.9-5 5.2v2.3H7V13h3v9z"/>
    </svg>
    <ActionIcon v-else-if="kind === 'audio' || kind === 'video'" :name="kind === 'audio' ? 'audio' : 'play'" />
    <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round">
      <template v-if="kind === 'image'">
        <rect x="3" y="4" width="18" height="16" rx="3"/><path d="m3 16 5-5 6 6 4-4 3 3"/><circle cx="15.6" cy="9" r="1.55"/>
      </template>
      <path v-else d="M4 9h16v11H4zM3 5h18v4H3zM9 13h6"/>
    </svg>
  </span>
</template>

<style scoped>
.archive-mark { display:inline-grid; place-items:center; flex:none; color:#d4bbfc; background:#c49fff22; border-radius:12px; }
.archive-mark svg { width:1em; height:1em; }
.x { color:var(--text); background:#e8e4ff14; }
.instagram { color:#ffa4bb; background:#ee70931c; }
.facebook { color:#9dc3ff; background:#7e9dff20; }
.image { color:#97dbcb; background:#65d4b51c; }
.video { color:var(--accent); background:var(--accent-soft); }
.audio { color:#ffdc96; background:#ffc4611a; }
</style>
