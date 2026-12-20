<script setup lang="ts">
useHead({ title: 'Settings — Inkrail' })
const sources = useAdultVisibility()
const { adultTitles } = useLibraryVisibility()
const privateTabs = usePrivateLibraryTabs()
</script>

<template>
  <div class="settings-page">
    <header><h1>Settings</h1></header>
    <nav aria-label="Settings" class="settings-links">
      <NuxtLink to="/ai-agents"><NavPortrait name="workspace" /> AI agent settings <ActionIcon name="next" /></NuxtLink>
      <NuxtLink to="/translation-settings"><NavPortrait name="guide" /> Translation settings <ActionIcon name="next" /></NuxtLink>
      <NuxtLink to="/https"><NavPortrait name="lock" /> HTTPS by IP <ActionIcon name="next" /></NuxtLink>
      <NuxtLink to="/download-settings"><NavPortrait name="filter" /> Download settings <ActionIcon name="next" /></NuxtLink>
      <NuxtLink to="/repositories"><NavPortrait name="repositories" /> Repositories <ActionIcon name="next" /></NuxtLink>
      <NuxtLink to="/docs"><NavPortrait name="guide" /> Help &amp; docs <ActionIcon name="next" /></NuxtLink>
    </nav>

    <section id="display" aria-labelledby="display-heading">
      <h2 id="display-heading">Display</h2>
      <h3>Adult content <span>18+</span></h3>
      <div class="display-options">
        <label>
          <NavPortrait name="browse" />
          <span>Sources &amp; extensions<small id="display-sources">Browse and online search</small></span>
          <input v-model="sources" type="checkbox" role="switch" aria-label="Show adult sources and extensions" aria-describedby="display-sources" />
        </label>
        <label>
          <NavPortrait name="library" />
          <span>Library titles<small id="display-library">Regular and private libraries, including search</small></span>
          <input v-model="adultTitles" type="checkbox" role="switch" aria-label="Show adult titles in all libraries" aria-describedby="display-library" />
        </label>
      </div>
      <h3>Library tabs</h3>
      <div class="display-options">
        <label>
          <NavPortrait name="lock" />
          <span>Private libraries<small id="display-private">Always available in Switch library</small></span>
          <input v-model="privateTabs" type="checkbox" role="switch" aria-label="Show private library tabs" aria-describedby="display-private" />
        </label>
      </div>
    </section>

    <CloudSettings />
    <BrowserSessions />
  </div>
</template>

<style scoped>
.settings-page { max-width:680px; margin-inline:auto; padding:18px 16px 48px; }
h1 { font:710 clamp(1.7rem,7.4vw,2rem)/1.15 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif; letter-spacing:-.045em; }
.settings-links, .display-options { border:1px solid var(--line); background:var(--panel); border-radius:16px; overflow:hidden; }
.settings-links { margin:16px 0 14px; }
.settings-links a, .display-options label { display:flex; align-items:center; }
.settings-links a, .display-options label { gap:12px; font-size:.92rem; font-weight:570; padding:0 14px; min-height:50px; }
.settings-links a + a, .display-options label + label { border-top:1px solid var(--line); }
.settings-links .nav-portrait { color:var(--accent); }
.settings-links svg:last-child { margin-left:auto; color:var(--muted); }
#display { margin:20px 0; scroll-margin-top:76px; }
#display h2 { display:flex; align-items:center; gap:8px; font-size:1.1rem; font-weight:700; letter-spacing:-.025em; }
#display h3 span { font-size:.72rem; line-height:1.55; letter-spacing:.01em; color:var(--accent); background:var(--accent-soft); border-radius:6px; padding:0 6px; }
#display h3 { display:flex; align-items:center; gap:8px; font-size:.85rem; line-height:1.4; font-weight:580; color:var(--muted); margin:14px 0 7px; }
.display-options label { cursor:pointer; padding-block:10px; min-height:62px; line-height:1.3; }
.display-options label:active { background:var(--accent-soft); }
.display-options label > span { flex:1; min-width:0; }
.display-options small { display:block; margin-top:3px; color:var(--muted); font-size:.77rem; font-weight:400; }
.settings-page .nav-portrait { width:44px; height:31px; flex:none; }
.display-options input { margin:0; }
@media(max-width:359px) {
  .settings-links a, .display-options label { gap:8px; padding-inline:10px; }
  .settings-page .nav-portrait { width:32px; }
  .settings-page { padding-inline:12px; }
}
</style>
