<script setup lang="ts">
import { computed, ref, watch } from 'vue'

definePageMeta({
  middleware: [to => {
    if (typeof to.query.source !== 'string' || !to.query.source) return navigateTo('/repositories', { replace: true })
  }]
})
const route = useRoute()
const fromSources = computed(() => route.query.from === 'sources')
const source = computed(() => String(route.query.source || ''))
const { data, error, refresh } = await useLazyFetch<any>('/api/extensions', { query: { source } })
const item = computed(() => data.value?.installed?.find((p: any) => p.manifest.id === source.value))
const settings = ref<Record<string, string>>({})
const busy = ref(false), problem = ref(''), notice = ref(''), confirmRemove = ref(false)
const invalidateCatalogs = useInvalidateCatalogs()
useHead({ title: 'Source settings — Inkrail' })
watch(item, value => { settings.value = { ...value?.settings } }, { immediate: true })
async function apply(action: string) {
  if (busy.value) return
  busy.value = true
  problem.value = ''
  notice.value = ''
  try {
    const config={...settings.value}
    await $fetch('/api/extensions', { method: 'POST', body: {
      action, source: source.value, config: action === 'configure' ? config : undefined
    } })
    invalidateCatalogs()
    clearNuxtData('browse-summary')
    if (action === 'uninstall') { await navigateTo('/extensions'); return }
    await refresh()
    if (item.value?.manifest.capabilities.includes('browser')) await refreshNuxtData('source-browser-sessions')
    notice.value = action === 'configure' ? 'Settings saved.' : 'Source updated.'
  } catch (err: any) { problem.value = err.data?.data?.message || err.data?.statusMessage || 'Could not apply this change.' }
  finally { busy.value = false; confirmRemove.value = false }
}
</script>
<template>
  <div class="mx-auto max-w-2xl px-4 pt-2 pb-8">
    <NuxtLink class="inline-flex min-h-11 items-center gap-1 text-sm text-gold" :to="fromSources ? '/sources' : '/extensions'"><ActionIcon name="back" /> {{ fromSources ? 'Sources' : 'Extensions' }}</NuxtLink>
    <h1 class="font-serif text-3xl">Source settings</h1>
    <p v-if="error" class="mt-5" role="alert">Could not load source settings.
      <NuxtLink v-if="error.statusCode === 401" class="text-gold" :to="{ path: '/login', query: { returnTo: route.fullPath } }">Owner sign-in</NuxtLink>
      <button v-else class="text-gold" @click="refresh()">Retry</button>
    </p>
    <LoadingSkeleton v-else-if="!data" variant="settings" class="mt-4" label="Loading source settings" />
    <p v-else-if="!item" class="mt-4 text-muted">This source is no longer installed.</p>
    <article v-else class="surface mt-4 rounded-2xl p-4">
      <div class="flex flex-wrap items-center gap-2">
        <h2 class="text-lg">{{ item.manifest.name }}</h2>
        <span class="badge badge-muted">{{ item.manifest.version }}</span>
        <span class="badge" :class="item.enabled ? 'badge-good' : 'badge-muted'">{{ !item.enabled ? 'Disabled' : item.manifest.mediaType === 'FORUM' ? 'Enabled' : item.running ? 'Running' : 'Ready' }}</span>
      </div>
      <p class="mt-1 text-xs text-muted">{{ item.manifest.id }} · Publisher {{ item.publisher.slice(0,16) }}…</p>
      <p v-if="problem" role="alert" class="mt-3 text-sm text-[#ffaca4]">{{ problem }}</p>
      <p v-if="notice" role="status" class="mt-3 text-sm text-gold">{{ notice }}</p>
      <ForumAccess v-if="item.enabled && item.manifest.capabilities.includes('threads')" :key="source + item.settings?.browserEngine" :manifest="item.manifest" />
      <BrowserSessions v-if="source==='wtr-lab' && item.enabled && item.manifest.capabilities.includes('browser')" :key="source+item.settings?.browserEngine" :site="source" />
      <form v-if="item.manifest.settings.length" class="my-5 grid gap-4" @submit.prevent="apply('configure')">
        <label v-for="field in item.manifest.settings" :key="field.key" class="grid min-w-0 gap-2 text-sm">{{ field.label }}
          <select v-if="field.type === 'select'" v-model="settings[field.key]" class="field min-w-0"><option v-for="option in field.options" :key="option">{{ option }}</option></select>
          <input v-else v-model="settings[field.key]" :type="field.type === 'secret' ? 'password' : 'text'" class="field min-w-0" :placeholder="item.configuredKeys.includes(field.key) ? 'Saved · leave untouched to keep' : 'Not configured'" autocomplete="off"
            :disabled="busy" spellcheck="false" autocapitalize="none" />
          <small v-if="field.key === 'browserEngine' && item.manifest.mediaType === 'FORUM'" class="text-muted">
            Switching browsers keeps each forum profile separate.
          </small>
          <small v-if="field.key==='browserEngine' && item.manifest.mediaType==='NOVEL'" class="text-muted">
            Each browser keeps a separate sign-in.
            <span v-if="source==='twkan' || source==='wtr-lab'">
              On Windows x64, <a class="text-gold underline" href="https://github.com/castrix/inkrail-sources/tree/main/src/windows" target="_blank" rel="noopener noreferrer">install the WebView2 helper</a> before switching from Chromium.
            </span>
          </small>
          <small v-if="field.key==='imageBrowser'" class="text-muted">
            {{ settings[field.key]==='Windows WebView2' ? 'Opens full-size photos with the Windows viewer on this PC.' : 'Uses the forum browser engine with a separate image profile.' }}
          </small>
        </label>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-primary" :disabled="busy">Save settings</button>
        </div>
      </form>
      <div class="mt-4 flex flex-wrap gap-2">
        <NuxtLink v-if="item.enabled" class="btn btn-quiet" :to="'/sources/' + source">Browse</NuxtLink>
        <button class="btn btn-quiet" :disabled="busy" @click="apply(item.enabled ? 'disable' : 'enable')">{{ item.enabled ? 'Disable' : 'Enable' }}</button>
        <button v-if="item.enabled" class="btn btn-quiet" :disabled="busy" @click="apply('restart')">Restart</button>
        <button v-if="item.previous" class="btn btn-quiet" :disabled="busy" @click="apply('rollback')">Rollback to {{ item.previous.manifest.version }}</button>
        <button class="btn btn-quiet text-[#ffaca4]" :disabled="busy" @click="confirmRemove = true">Uninstall</button>
      </div>
    </article>
    <BrowserSessions v-if="source!=='wtr-lab' && item?.enabled && item.manifest.capabilities.includes('browser')" :key="source" :site="source" />
    <AppDialog v-if="confirmRemove" title="Uninstall source?" @close="!busy && (confirmRemove = false)">
      <p>Downloads and reading progress stay on this computer. You can reinstall the source from Browse.</p>
      <div class="mt-5 flex justify-end gap-2">
        <button class="btn btn-quiet" :disabled="busy" @click="confirmRemove = false">Cancel</button>
        <button class="btn btn-danger" :disabled="busy" @click="apply('uninstall')">Uninstall</button>
      </div>
    </AppDialog>
  </div>
</template>
