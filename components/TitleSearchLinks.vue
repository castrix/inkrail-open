<script setup lang="ts">
import type { TitleLink } from '~/shared/utils/title-search'
defineProps<{ links: TitleLink[], chips?: boolean }>()
</script>

<template>
  <NuxtLink v-for="(link,i) in links" :key="link.kind + i" :to="link.to"
    :title="(link.to.path === '/search' ? 'Search everywhere for ' : 'Search this source for ') + link.to.query.q"
    class="metadata-link" :class="[link.kind, { chip: chips }]" :data-search-by="link.kind" :prefetch="false"
    @click.capture="linkFlight(link.to.path === '/search' ? 'search' : 'browse', $event)">
    <ActionIcon v-if="!chips && link.kind !== 'tag'" name="search" />{{ link.label }}
  </NuxtLink>
</template>

<style scoped>
.metadata-link {
  color:inherit; display:inline; overflow-wrap:anywhere; text-underline-offset:3px;
  text-decoration:underline dotted #ffab8999; padding-block:3px; font-weight:500;
}
.metadata-link + .metadata-link:not(.chip) { margin-left:.55em; }
.metadata-link svg { font-size:.86em; margin-right:.3em; color:var(--accent); }
.metadata-link.chip {
  display:inline-flex; align-items:center; flex:none; white-space:nowrap;
  font-size:.79rem; font-weight:400; color:#cec9dc; padding:4px 9px; min-height:30px;
  border:1px solid #ffffff26; border-radius:8px; text-decoration:none;
}
.metadata-link.chip.category { background:var(--accent-soft); color:var(--accent); border-color:transparent; }
.metadata-link:hover, .metadata-link:focus-visible, .metadata-link:active { color:var(--accent); border-color:currentColor; }
</style>
