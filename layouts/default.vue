<script setup lang="ts">
const config = useRuntimeConfig()
const route = useRoute()
const passwordless = useState('owner-auth-optional', () => false)
const reader = computed(() => route.name?.toString().includes('chapters') || route.path.endsWith('/read'))
const publicGuide = useState('public-guide', () => false)
const framed = computed(() => !reader.value && route.path !== '/login' && !(publicGuide.value && route.path.startsWith('/docs')))
useHead(() => ({
  meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' }]
}))
const shell = ref<HTMLElement | null>(null)
function resizeShell() {
  const installed = (navigator as Navigator & { standalone?: boolean }).standalone === true
  shell.value?.toggleAttribute('data-ios-home', installed)
  if (installed) shell.value?.style.setProperty('--device-height', window.screen.height + 'px')
  const viewport = window.visualViewport
  if (viewport && viewport.height > 0 && viewport.scale === 1) shell.value?.style.setProperty('--visible-height', viewport.height + 'px')
}
onMounted(() => {
  resizeShell()
  window.visualViewport?.addEventListener('resize', resizeShell)
  window.addEventListener('pageshow', resizeShell)
  window.addEventListener('resize', resizeShell)
})
onBeforeUnmount(() => {
  window.visualViewport?.removeEventListener('resize', resizeShell)
  window.removeEventListener('pageshow', resizeShell)
  window.removeEventListener('resize', resizeShell)
})
watch(() => route.path, () => {
  // On mobile the guide has already positioned this scroll container at the requested section.
  if (route.hash && route.path.startsWith('/docs/')) return
  shell.value?.querySelector('main')?.scrollTo(0, 0)
})
const activeWorkers = useState<number | null>('active-workers', () => null)
async function refreshWorkerCount() {
  if (framed.value) activeWorkers.value = await $fetch<number>('/api/jobs/worker-count')
}
onMounted(() => { void refreshWorkerCount().catch(() => {}) })
useVisiblePolling(refreshWorkerCount, 5000)
const menu = ref(false)
const primary = [
  { path: '/library', title: 'Library', icon: 'library' },
  { path: '/sources', title: 'Browse', icon: 'browse' },
  { path: '/search', title: 'Search', icon: 'search' },
  { path: '/admin', title: 'Workspace', icon: 'workspace' }
] as const
const tools = [
  { path: '/offline.html', title: 'Offline library', icon: 'bookmark' },
  { path: '/files', title: 'Downloaded files', icon: 'folder' },
  { path: '/extensions', title: 'Extensions', icon: 'extension' },
  { path: '/schedules', title: 'Daily sync', icon: 'calendar' },
  { path: '/apps', title: 'Apps', icon: 'grid' },
  { path: '/docs', title: 'Help & docs', icon: 'guide' },
  { path: '/speedtest', title: 'Speed test', icon: 'speed' },
  { path: '/download-settings', title: 'Download settings', icon: 'filter' },
  { path: '/settings', title: 'Settings', icon: 'settings' }
] as const
// On a tool page the More slot carries that tool's pose until the sheet opens.
const activeTool = computed(() => tools.find(item => item.path !== '/extensions' && selected(item.path)))
const moreIcon = computed(() => {
  if (menu.value) return 'more'
  if (activeTool.value?.icon === 'calendar') return syncSections.find(section => selected(section.path))?.slug ?? 'calendar'
  return activeTool.value?.icon ?? 'more'
})
function returnToTop(event: MouseEvent, path: string) {
  if (route.path !== path || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  const scroller = window.matchMedia('(max-width:959px)').matches ? shell.value?.querySelector('main') : window
  scroller?.scrollTo({ top: 0, behavior: 'instant' })
}
function selected(path: string) {
  if (path === '/settings' && ['/cloud-backup', '/ai-agents', '/translation-settings', '/https'].includes(route.path)) return true
  if (path === '/sources' && ['/extensions', '/migrate', '/extension-settings', '/repositories'].includes(route.path)) return true
  if (path === '/library' && /^\/(novels|manga|cloud-bin)(\/|$)/.test(route.path)) return true
  return route.path === path || route.path.startsWith(path + '/')
}
watch(() => route.fullPath, () => { menu.value = false })
async function logout() {
  await $fetch('/api/auth/logout', { method: 'POST' })
  await navigateTo('/login')
}
</script>

<template>
  <div ref="shell" class="min-h-screen" :class="{ 'reading-room': !reader, 'room-framed': framed }">
    <a href="#main-content" class="skip-link">Skip to content</a>
    <ActionFlights v-if="framed" />
    <InkrailHeader v-if="framed" :name="config.public.appName" />
    <NavIllustrationDefs v-if="framed" />
    <aside v-if="framed" class="room-rail">
      <nav class="room-primary" :class="{ covered: menu }" aria-label="Primary">
        <NuxtLink v-for="item in primary" :key="item.path" :to="item.path" @click="returnToTop($event, item.path)" :aria-current="selected(item.path) ? 'location' : undefined" :class="{ chosen: selected(item.path) }">
          <span class="nav-art" :data-landing="item.icon">
            <span v-if="item.path === '/admin' && activeWorkers !== null && activeWorkers > 0" class="worker-count" :class="{ wide: activeWorkers >= 100 }" :aria-label="`${activeWorkers} active workers`" :title="`${activeWorkers} active workers`">{{ activeWorkers }}</span>
            <NavPortrait :name="item.icon" />
          </span>{{ item.title }}
        </NuxtLink>
        <button class="room-tools-trigger" data-landing="more" :class="{ chosen: menu || activeTool }" :aria-expanded="menu" aria-haspopup="dialog" @click="menu = true">
          <NavPortrait :key="moreIcon" :name="moreIcon" />More
        </button>
      </nav>
      <nav class="room-secondary" aria-label="Tools">
        <h2>Tools</h2>
        <template v-for="item in tools" :key="item.path">
          <DailySyncMenu v-if="item.path === '/schedules'" data-landing="more" />
          <NuxtLink v-else :to="item.path" :external="item.path === '/offline.html'" :aria-current="selected(item.path) ? 'location' : undefined" :class="{ chosen: selected(item.path) }"><NavPortrait :name="item.icon" />{{ item.title }}</NuxtLink>
        </template>
        <button v-if="!passwordless" @click="logout"><NavPortrait name="lock" />Lock Inkrail</button>
      </nav>
    </aside>
    <AppDialog v-if="menu && framed" class="tools-sheet" title="Tools" @close="menu = false">
      <template #title><NavPortrait class="nav-arrival" name="more" />Tools</template>
      <nav class="room-tool-links" aria-label="Tools">
        <template v-for="item in tools" :key="item.path">
          <DailySyncMenu v-if="item.path === '/schedules'" @select="menu = false" />
          <NuxtLink v-else :to="item.path" :external="item.path === '/offline.html'" :aria-current="selected(item.path) ? 'location' : undefined" :class="{ chosen: selected(item.path) }" @click="menu = false">
            <NavPortrait :name="item.icon" />{{ item.title }}<ActionIcon class="ml-auto" name="next" />
          </NuxtLink>
        </template>
        <button v-if="!passwordless" @click="logout"><NavPortrait name="lock" />Lock Inkrail</button>
      </nav>
    </AppDialog>
    <!-- Changing this element or its key remounts the incoming page and
         cancels its in-flight request when the reader hides the navigation. -->
    <main id="main-content" tabindex="-1"><slot /></main>
  </div>
</template>

<style scoped>
.nav-art { display:inline-flex; position:relative; }
.worker-count {
  position:absolute; z-index:1; top:0; right:max(-20px, calc(22px - 10vw));
  min-width:14px; padding:0 2px; border-radius:1rem; background:var(--accent); color:var(--ink); text-align:center;
  font-size:10px; font-weight:700; line-height:13px; font-variant-numeric:tabular-nums;
}
/* On narrow phones, leave room above the laptop for three digits without moving the label. */
.worker-count + .nav-portrait { position:relative; right:clamp(0px, calc(37px - 10vw), 5px); }
.worker-count.wide + .nav-portrait { right:clamp(0px, calc(42px - 10vw), 10px); }
@media (min-width:960px) {
  .room-primary a { position:relative; }
  .nav-art { position:static; }
  .worker-count { top:calc(50% - .5rem); right:9px; min-width:1rem; padding:0 .2rem; line-height:1rem; }
}
@media (min-width:640px) and (max-width:959px) and (max-height:500px) {
  .worker-count { top:-8px; right:-11px; }
}
/* The rail is behind the modal. Its idle loops would repaint the blurred backdrop. */
.room-primary.covered :deep(.chosen .nav-portrait *) { animation-play-state:paused; }
@media (max-width:639px) {
  .app-dialog.tools-sheet { box-shadow:none; }
}
.nav-arrival { display:inline-block; width:60px; height:40px; vertical-align:middle; margin-right:7px; }
</style>
