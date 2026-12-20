<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BrowseItem, BrowseSummary } from '~/shared/utils/browse'
import { languageRow, preferredVariants } from '~/shared/utils/browse'
import { bridgeId, tachiyomiPublisher } from '~/shared/utils/tachiyomi'

const props = defineProps<{
  item: BrowseItem; summary: BrowseSummary; languages: string[]; source?: BrowseItem; installed: boolean; intent?: string
}>()
const emit = defineEmits<{ close: [], changed: [message: string] }>()
const route = useRoute()
const ownerLink = computed(() => ({ path: '/login', query: { returnTo: route.fullPath } }))
const variants = computed(() => [...(props.item.sources || [])].sort((a,b) =>
  languageRow(a.language).label.localeCompare(languageRow(b.language).label) || a.name.localeCompare(b.name)))
const selection = ref(preferredVariants(props.item, props.languages, import.meta.client ? navigator.language : 'en'))
const busy = ref(''), problem = ref(''), confirmRemove = ref(false)
const preferences = ref(props.source?.configurable && props.source.bridge ? props.source.id : '')
const canInstall = computed(() => props.summary.owner && (!props.item.bridge || (props.summary.runtime && selection.value.length)))
const installing = computed(() => !props.installed || props.intent === 'update')
const modified = computed(() => props.item.selected?.slice().sort().join(',') !== selection.value.slice().sort().join(','))
const selectedSources = computed(() => variants.value.filter(s => props.item.selected?.includes(s.id)))

function selectAllVariants() {
  selection.value = selection.value.length === variants.value.length ? [] : variants.value.map(v => v.id)
}
async function apply(action: 'install' | 'enable' | 'disable' | 'configure' | 'remove') {
  if (busy.value) return
  const item = props.item
  busy.value = action
  problem.value = ''
  try {
    if (item.bridge) {
      await $fetch('/api/extensions/tachiyomi', { method: 'POST', body: {
        action, repoId: item.repoId, packageName: item.packageName, version: item.update || item.version,
        ...(['install', 'configure'].includes(action) ? { selected: selection.value } : {})
      } })
    } else {
      await $fetch('/api/extensions', { method: 'POST', body: {
        action: action === 'remove' ? 'uninstall' : action, source: item.id, fingerprint: item.publisher
      } })
    }
    const verb = { install: props.installed ? 'updated' : 'installed', enable: 'enabled', disable: 'disabled', configure: 'saved', remove: 'uninstalled' }[action]
    emit('changed', item.name + ' · ' + item.repoBadge + ' ' + verb + '.')
  } catch (error: any) {
    problem.value = error.data?.data?.message || error.data?.statusMessage || 'Could not apply this change. Try again.'
  } finally { busy.value = '' }
}
</script>
<template>
  <AppDialog class="browse-dialog" :title="item.name" @close="!busy && emit('close')">
    <div v-if="item.builtIn" class="package-content">
      <div class="flex items-center gap-3">
        <ShelfIllustration scene="archive" class="w-24" />
        <p class="browse-note">Import posts, media and archives by URL. Open saved downloads in your library.</p>
      </div>
      <div class="package-actions">
        <NuxtLink class="btn btn-primary grow" to="/sources/archive"><ActionIcon name="download" /> Import from URL</NuxtLink>
        <NuxtLink class="btn btn-quiet grow" to="/sources/archive?settings=cookies"><ActionIcon name="key" /> Session cookies</NuxtLink>
      </div>
    </div>
    <div v-else class="package-content">
      <div class="browse-main">
        <BrowseSymbol :item="item" />
        <div class="browse-label"><strong>{{ item.repository }}</strong>
          <span class="browse-detail">{{ languageRow(item.language).label }} {{ item.version || '' }} {{ item.contentRating === 'ADULT' ? '18+' : item.contentRating === 'MIXED' ? 'Mixed content' : '' }}</span>
        </div>
      </div>
      <p class="package-id">{{ item.id }}</p>
      <p class="browse-note">Publisher {{ (item.publisher || (item.bridge && tachiyomiPublisher.signingKey) || '')?.slice(0, 16) }}…</p>
      <p v-if="item.detached" class="browse-note">This source is installed. Its repository is disconnected. <NuxtLink class="text-gold" to="/repositories">Add its repository</NuxtLink> to check for updates.</p>
      <template v-if="!summary.owner">
        <p class="browse-note">Sign in as the owner to install extensions or change settings.</p>
        <NuxtLink class="btn btn-primary" :to="ownerLink">Owner sign-in</NuxtLink>
      </template>
      <template v-else-if="confirmRemove">
        <p>Uninstall this extension and its sources? Library entries, downloaded pages and reading positions will stay.</p>
        <div class="dialog-actions">
          <button class="browse-link" :disabled="!!busy" @click="confirmRemove = false">Cancel</button>
          <button class="btn btn-danger" :disabled="!!busy" @click="apply('remove')">Uninstall extension</button>
        </div>
      </template>
      <template v-else-if="preferences">
        <button class="browse-link text-left" @click="preferences = ''"><ActionIcon name="back" /> Back to extension</button>
        <BrowsePreferences :key="preferences" :source="preferences" />
      </template>
      <template v-else>
        <p v-if="item.bridge && !summary.runtime" class="browse-note">Tachiyomi support needs repair. <NuxtLink class="text-gold" to="/docs/browse#tachiyomi-compatibility">Retry setup on the host</NuxtLink>.</p>
        <p v-if="installing" class="browse-note">This extension runs code on your computer. Install only if you trust {{ item.repository }}.</p>
        <div v-else class="package-actions">
          <NuxtLink v-if="!item.bridge" class="btn btn-quiet" :to="{ path: '/extension-settings', query: { source: item.id } }">Source settings</NuxtLink>
          <button class="btn btn-quiet" :disabled="!!busy" @click="apply(item.enabled ? 'disable' : 'enable')">{{ item.enabled ? 'Disable' : 'Enable' }}</button>
          <button class="btn btn-quiet text-[#ffaca4]" :disabled="!!busy" @click="confirmRemove = true">Uninstall</button>
        </div>
        <template v-if="!installing && item.enabled">
          <NuxtLink v-if="!item.bridge" :to="'/sources/' + item.id + (item.mediaType === 'REELS' ? '/explore' : '')" class="browse-link text-left">Open source</NuxtLink>
          <div v-for="variant in selectedSources" :key="variant.id" class="language-row">
            <NuxtLink class="browse-link" :to="'/sources/' + bridgeId(variant.id, item.repoId)">{{ variant.name }} · {{ languageRow(variant.language).label }}</NuxtLink>
            <button v-if="variant.configurable" class="row-tool" :aria-label="languageRow(variant.language).label + ' preferences'" @click="preferences = bridgeId(variant.id, item.repoId)"><ActionIcon name="settings" /></button>
          </div>
        </template>
        <template v-if="item.bridge && variants.length > 1">
          <div class="language-bar"><strong>Source languages</strong>
            <button class="browse-link" @click="selectAllVariants">{{ selection.length === variants.length ? 'Clear all' : 'Select all' }}</button>
          </div>
          <div class="variant-scroll">
            <label v-for="v in variants" :key="v.id" class="language-row">
              <span><strong dir="auto">{{ languageRow(v.language).native }}</strong><small>{{ languageRow(v.language).label }}{{ v.name !== item.name ? ' · ' + v.name : '' }}</small></span>
              <input v-model="selection" :aria-label="languageRow(v.language).label" :value="v.id" type="checkbox" role="switch" :disabled="!!busy" />
            </label>
          </div>
        </template>
        <button v-if="installing" class="btn btn-primary" :disabled="!!busy || !canInstall" @click="apply('install')">
          {{ busy ? 'Verifying and installing…' : (item.update ? 'Update to ' + item.update : 'Install ' + item.name) }}
        </button>
        <button v-else-if="item.bridge && variants.length > 1" class="btn btn-primary" :disabled="!!busy || !modified || !selection.length" @click="apply('configure')">Save languages</button>
      </template>
      <p v-if="problem" role="alert" class="browse-note">{{ problem }}</p>
    </div>
  </AppDialog>
</template>
