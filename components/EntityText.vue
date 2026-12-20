<script setup lang="ts">
import type { EntityTextSegment, ReaderEntity } from '~/shared/utils/encyclopedia'

const props = defineProps<{ text: string, match: (text: string) => EntityTextSegment[] }>()
const emit = defineEmits<{ select: [entity: ReaderEntity, event: MouseEvent] }>()
const segments = computed(() => props.match(props.text))

// A native button is an atomic box even with display:inline. Let the paragraph
// lay out the term as text, with the same Enter and Space behavior as a button.
function activate(event: KeyboardEvent) {
  if (!event.repeat) (event.currentTarget as HTMLElement).click()
}
</script>

<template>
  <template v-for="(segment, index) in segments" :key="`${index}-${segment.text}`">
    <span v-if="segment.entity" role="button" tabindex="0" aria-haspopup="dialog"
      class="inline cursor-help border-b border-dotted border-current/40 transition-colors hover:border-current hover:bg-current/[.06]"
      @click.stop="emit('select', segment.entity, $event)"
      @keydown.enter.prevent="activate" @keydown.space.prevent @keyup.space.prevent="activate"
    >{{ segment.text }}</span><template v-else>{{ segment.text }}</template>
  </template>
</template>
