<script setup lang="ts">
import { languageRow, type BrowseItem } from '~/shared/utils/browse'
const props = defineProps<{ item: BrowseItem, extension?: boolean }>()
const language = computed(() => languageRow(props.item.language).label)
const rating = computed(() => props.item.contentWarning || props.item.contentRating)
</script>
<template>
  <span class="browse-label">
    <strong dir="auto">{{ item.name }}</strong>
    <span class="browse-detail">
      <span class="browse-language">{{ item.builtIn ? 'Import from URL' : language }}</span>
      <span v-if="extension">{{ item.version }}</span>
      <span v-else-if="!item.builtIn">{{ item.mediaType === 'REELS' ? 'Reels' : item.mediaType === 'FORUM' ? 'Forum' : item.mediaType === 'NOVEL' ? 'Novel' : 'Manga' }}</span>
      <span v-if="rating === 'ADULT'" class="age-warning">18+</span>
      <span v-else-if="rating === 'MIXED'" class="age-warning">Mixed</span>
      <span v-if="item.repoBadge" class="repository-name" :title="item.repository">{{ item.repoBadge }}</span>
      <span v-if="item.enabled === false" class="age-warning">Off</span>
    </span>
  </span>
</template>
