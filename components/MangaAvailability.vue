<script setup lang="ts">
import { sourceLanguage } from '~/shared/utils/tachiyomi'
import type { MangaAvailability as Availability } from '~/shared/scraper/types'

const props = defineProps<{ directory: Availability, source: string, language: string }>()
const newestFirst = ref(true)
const limit = ref(30)
const releases = computed<Availability['externalChapters']>(() => props.directory.externalChapters)
const editions = computed(() => props.directory.editions.map(edition => ({
  name: sourceLanguage(edition.language),
  path: '/sources/' + encodeURIComponent(props.source) + '/books/' + encodeURIComponent(edition.sourceNovelId)
})).sort((a,b) => a.name.localeCompare(b.name)))
const host = (url: string) => new URL(url).hostname
const publisher = computed(() => {
  const hosts = new Set(releases.value.map((ch: { url: string }) => host(ch.url)))
  return hosts.size === 1 ? host(releases.value[0]!.url) : ''
})
const visible = computed(() => newestFirst.value
  ? releases.value.slice(-limit.value).reverse() : releases.value.slice(0,limit.value))
</script>

<template>
  <section class="mt-5" aria-labelledby="edition-label">
    <div class="flex items-center gap-2">
      <ActionIcon name="language" class="text-gold" />
      <h2 id="edition-label" class="text-sm font-semibold">{{ sourceLanguage(language) }} · {{ releases.length ? 'Publisher only' : 'No chapters yet' }}</h2>
    </div>
    <p class="mt-1 text-sm leading-relaxed text-muted break-words">
      <template v-if="releases.length">These releases open on {{ publisher || 'the publisher’s website' }}. They can’t be downloaded in Inkrail.</template>
      <template v-else>There are no chapters to read or download in this language yet.</template>
    </p>
    <div v-if="editions.length" class="mt-4">
      <h3 class="mb-2 text-xs font-semibold text-muted">Read in Inkrail</h3>
      <div class="flex flex-wrap gap-2">
        <NuxtLink v-for="edition in editions" :key="edition.path" :to="edition.path" :prefetch="false"
          class="btn btn-quiet edition">{{ edition.name }} <ActionIcon name="next" /></NuxtLink>
      </div>
    </div>
    <template v-if="releases.length">
      <div class="mt-5 mb-2 flex items-center justify-between gap-2">
        <h3 class="font-serif text-xl font-semibold">{{ releases.length }} {{ releases.length === 1 ? 'release' : 'releases' }}</h3>
        <button type="button" class="btn btn-quiet" @click="newestFirst = !newestFirst; limit = 30">
          <ActionIcon name="sort" /> {{ newestFirst ? 'Newest first' : 'Oldest first' }}
        </button>
      </div>
      <ul class="surface divide-y divide-white/10 overflow-hidden rounded-xl">
        <li v-for="item in visible" :key="item.url">
          <a :href="item.url" target="_blank" rel="noopener noreferrer" class="flex min-h-11 items-center justify-between gap-2 px-3 py-3 text-sm text-gold">
            <span class="min-w-0 break-words">{{ item.titleOriginal }}<small v-if="!publisher" class="block text-muted">{{ host(item.url) }}</small></span>
            <ActionIcon name="external" class="shrink-0" />
          </a>
        </li>
      </ul>
      <button v-if="limit < releases.length" type="button" class="btn btn-quiet mt-2 w-full" @click="limit += 30">Show more · {{ releases.length - limit }} left</button>
    </template>
  </section>
</template>

<style scoped>
.edition { min-height: 2.5rem; font-size: .8125rem; padding: .375rem .625rem; }
.edition :deep(svg) { width: .875rem; height: .875rem; color: var(--gold); }
</style>
