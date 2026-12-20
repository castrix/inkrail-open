<script setup lang="ts">
defineProps<{ id: string; to: string; title: string; cover?: string | null; coverTitle?: string }>()
const emit = defineEmits<{ options: [] }>()
</script>

<template>
  <article :data-book-id="id" class="shelf-book">
    <NuxtLink no-prefetch :to="to" class="book-link">
      <BookCover :src="cover" :title="coverTitle || title" class="book-art" />
      <div class="book-copy">
        <div class="book-kind"><slot name="kind" /></div>
        <h2 class="line-clamp-2">{{ title }}</h2>
        <slot />
      </div>
    </NuxtLink>
    <button class="shelf-actions" type="button" :aria-label="'Options for ' + title" @click="emit('options')"><ActionIcon name="more" hint /></button>
  </article>
</template>
