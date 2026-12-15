<script setup lang="ts">
import { computed, ref, watch, nextTick, onMounted } from 'vue'
import { guides, guideFile, guidePath, guideSource, renderGuide } from '~/shared/utils/docs'

const documents = import.meta.glob<string>('../../docs/*.md', { query: '?raw', import: 'default', eager: true })
const pages = guides.map(guide => {
  const text = documents['../../docs/' + guideFile(guide.slug)] || ''
  return { ...guide, text, index: [guide.title, guide.summary, text].join(' ').toLowerCase() }
})
const route = useRoute()
const router = useRouter()
const query = ref('')
const guest = useState('public-guide', () => false)
const home = computed(() => !route.params.slug)
const topic = computed(() => pages.find(item => item.slug === (route.params.slug || '')))
if (!home.value && !topic.value) throw createError({ statusCode: 404, statusMessage: 'Guide not found' })
const source = computed(() => guideSource(topic.value?.slug || ''))
const article = computed(() => renderGuide(topic.value?.text || ''))
const preview = ref<{ url: string, alt: string }>()
const searchBox = ref<HTMLInputElement>()
const body = ref<HTMLElement>()
const filtered = computed(() => {
  const terms = query.value.trim().toLowerCase().split(/\s+/)
  return pages.filter(item => terms.every(term => item.index.includes(term)))
})
const groups = computed(() => [...new Set(filtered.value.map(item => item.section))].map(name => ({
  name, items: filtered.value.filter(item => item.section === name)
})))
const next = computed(() => pages[pages.findIndex(item => item.slug === topic.value?.slug) + 1])
useHead(() => ({ title: (home.value ? 'Help & docs' : topic.value?.title) + ' — Inkrail' }))

async function copyValue(button: HTMLButtonElement) {
  const code = button.parentElement?.querySelector('code')
  if (!code?.textContent || button.disabled) return
  const label = button.textContent
  button.disabled = true
  try {
    await navigator.clipboard.writeText(code.textContent)
    button.textContent = 'Copied'
  } catch {
    // Clipboard access can be unavailable on a phone over local HTTP.
    const range = document.createRange()
    range.selectNodeContents(code)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    button.textContent = 'Selected'
  } finally {
    window.setTimeout(() => { button.textContent = label; button.disabled = false }, 1800)
  }
}

function follow(event: MouseEvent) {
  const target = event.target as HTMLElement
  const copy = target.closest<HTMLButtonElement>('.guide-copy')
  if (copy) { void copyValue(copy); return }
  const img = target.closest('.guide-shot')?.querySelector('img')
  if (img) { preview.value = { url: img.src, alt: img.alt }; return }
  const anchor = target.closest('a')
  if (!anchor || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || anchor.target === '_blank') return
  const href = anchor.getAttribute('href') || ''
  if (href === '/docs' || href.startsWith('/docs/') || href.startsWith('#')) {
    event.preventDefault()
    void router.push(href)
  }
}
function revealHeading() {
  if (!route.hash) return
  const heading = document.getElementById(route.hash.slice(1))
  if (heading && body.value?.contains(heading)) heading.scrollIntoView({ block: 'start' })
}
watch(() => route.fullPath, () => {
  query.value = ''
  preview.value = undefined
  nextTick(revealHeading)
})
onMounted(revealHeading)
</script>

<template>
  <div class="handbook" :class="{ standalone: guest }">
    <template v-if="guest"><NavIllustrationDefs />
      <NuxtLink v-if="home" to="/login" class="manual-link"><ActionIcon name="back" /> Unlock Inkrail</NuxtLink>
    </template>
    <nav v-if="!home" class="guide-bar" aria-label="Documentation">
      <NuxtLink to="/docs" class="manual-link"><ActionIcon name="back" /> Help &amp; docs</NuxtLink>
      <a class="manual-link" :href="source" target="_blank" rel="noopener noreferrer">GitHub <ActionIcon name="external" /></a>
    </nav>
    <template v-if="home">
      <header class="guide-cover">
        <div><p>Inkrail Open</p><h1>Help &amp; docs</h1></div>
        <NavPortrait name="guide" />
      </header>
      <div class="guide-search"><ActionIcon name="search" />
        <input ref="searchBox" v-model="query" type="search" aria-label="Search the guides" placeholder="Search the guides" enterkeyhint="search" />
        <button v-if="query" type="button" aria-label="Clear search" @click="query = ''; searchBox?.focus()"><ActionIcon name="clear" /></button>
      </div>
      <span class="sr-only" role="status">{{ filtered.length }} guides</span>
      <section v-if="!filtered.length" class="guide-empty"><NavPortrait name="search" /><h2>No guide found</h2><p>Try a shorter phrase like “sync” or “source”.</p></section>
      <div class="guide-groups">
        <section v-for="group in groups" :key="group.name" :class="{ 'guide-intro': group.items[0]?.slug === 'start' }">
          <h2>{{ group.name }}</h2>
          <div class="guide-links">
            <NuxtLink v-for="item in group.items" :key="item.slug" :to="guidePath(item.slug)">
              <NavPortrait :name="item.icon" />
              <div><strong>{{ item.title }}</strong><small>{{ item.summary }}</small></div>
              <ActionIcon name="next" />
            </NuxtLink>
          </div>
        </section>
      </div>
      <footer><a class="manual-link" :href="source" target="_blank" rel="noopener noreferrer">Read on GitHub <ActionIcon name="external" /></a></footer>
    </template>
    <template v-else-if="topic">
      <div class="guide-layout">
        <aside v-if="article.sections.length" class="guide-outline">
          <p>On this page</p>
          <a v-for="section in article.sections" :key="section.id" :href="'#' + section.id">{{ section.label }}</a>
        </aside>
        <div class="guide-content">
          <article ref="body" class="guide-article" @click="follow" v-html="article.html"></article>
          <footer>
            <NuxtLink v-if="next" class="guide-next" :to="guidePath(next.slug)"><span>Next guide<strong>{{ next.title }}</strong></span><ActionIcon name="next" /></NuxtLink>
            <NuxtLink v-else class="manual-link" to="/docs"><ActionIcon name="back" /> All guides</NuxtLink>
          </footer>
        </div>
      </div>
    </template>
    <AppDialog v-if="preview" class="guide-zoom" :title="preview.alt" @close="preview = undefined">
      <img :src="preview.url" :alt="preview.alt" width="804" height="1748" />
    </AppDialog>
  </div>
</template>

<style>
.handbook { width:min(100%,840px); margin-inline:auto; padding:12px clamp(12px,3vw,28px) 48px; color:var(--text,#f9f7f4); }
.handbook.standalone { padding-top:max(12px,env(safe-area-inset-top)); padding-bottom:max(28px,env(safe-area-inset-bottom)); }
.guide-cover,.guide-bar,.guide-search,.guide-links a,.guide-next,.manual-link { display:flex; align-items:center; }
.guide-cover,.guide-bar,.guide-next { justify-content:space-between; }
.guide-cover { padding:6px 5px 14px; }
.guide-cover p,.guide-outline p { text-transform:uppercase; letter-spacing:.14em; color:var(--accent); font-size:.67rem; font-weight:700; }
.guide-cover h1,.guide-article h1 { font:650 clamp(1.75rem,7vw,2.5rem)/1.12 Georgia,serif; letter-spacing:-.035em; text-wrap:balance; }
.guide-cover h1 { margin-top:5px; }
.guide-cover .nav-portrait { width:90px; height:60px; filter:drop-shadow(0 5px 9px #0003); }
.guide-search { min-height:46px; padding:0 0 0 13px; border:1px solid var(--line); border-radius:14px; color:var(--muted); background:var(--panel); }
.guide-search input { padding:11px 10px; flex:1; min-width:0; font-size:16px; background:none; color:var(--text,#fff); }
.guide-search input::-webkit-search-cancel-button { display:none; }
.guide-search input:focus { outline:none; }
.guide-search:focus-within { border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-soft); }
.guide-search button { display:grid; place-items:center; width:44px; min-height:44px; }
.guide-groups { display:grid; gap:16px; margin-top:18px; }
.guide-groups h2 { color:var(--muted); font-size:.82rem; line-height:1.5; margin:0 0 6px 3px; font-weight:600; }
.guide-links { background:var(--panel); border:1px solid var(--line); border-radius:16px; overflow:hidden; }
.guide-intro .guide-links { background:linear-gradient(108deg,var(--accent-soft),transparent 95%),var(--panel); border-color:color-mix(in srgb,var(--accent) 27%,transparent); }
.guide-links a { gap:10px; padding:10px 12px; min-height:64px; text-decoration:none; }
.guide-links a + a { border-top:1px solid var(--line); }
.guide-links a:focus-visible { outline-offset:-4px; }
.guide-links a:is(:active,:hover),.guide-next:hover { background:var(--accent-soft); }
.guide-links .nav-portrait { width:52px; height:36px; }
.guide-links a > div { flex:1; min-width:0; }
.guide-links a > svg:last-child { color:var(--muted); width:17px; }
.guide-links strong { display:block; font-size:.94rem; font-weight:620; line-height:1.3; }
.guide-links small { display:block; margin-top:3px; font-size:.78rem; color:var(--muted); line-height:1.36; text-wrap:pretty; }
.guide-empty { display:grid; justify-items:center; gap:9px; padding:40px 0; text-align:center; }
.guide-empty .nav-portrait { width:120px; height:80px; }
.guide-empty h2 { font-size:1.1rem; font-weight:600; }
.guide-empty p { color:var(--muted); font-size:.86rem; }
.guide-bar { margin:-8px 0 10px; }
.manual-link { width:fit-content; font-size:.88rem; color:var(--accent); gap:6px; min-height:44px; font-weight:520; }
.handbook footer { margin-top:22px; }
.handbook footer .manual-link { margin:auto; }
.guide-next { padding:14px 16px; border:1px solid var(--line); border-radius:14px; color:var(--muted); font-size:.78rem; }
.guide-next strong { display:block; font-size:1rem; margin-top:3px; font-weight:580; color:var(--accent); }
.guide-layout { display:grid; grid-template-columns:minmax(0,1fr); gap:26px; align-items:start; }
.guide-outline { display:none; }
.guide-article { overflow-wrap:anywhere; font-size:.98rem; line-height:1.68; color:color-mix(in srgb,var(--muted),white 55%); }
.guide-article :is(h1,h2,h3,strong) { color:#fcf8f5; }
.guide-article :is(h2,h3) { scroll-margin-top:78px; text-wrap:balance; letter-spacing:-.02em; line-height:1.28; font-weight:630; }
.guide-article h2 { font-size:1.27em; margin:1.7em 0 .5em; }
.guide-article h3 { font-size:1.08em; margin-top:1.4em; }
.guide-article :is(p,ul,ol,pre,blockquote) { margin-top:.8em; }
.guide-article h1 + p { font-size:1.02em; color:var(--muted); }
.guide-article a { color:var(--accent); text-decoration:underline; text-decoration-color:color-mix(in srgb, var(--accent),transparent 55%); text-underline-offset:3px; }
.guide-article :is(ul,ol) { padding-left:1.35em; }
.guide-article ol { list-style:decimal; }
.guide-article ul { list-style:disc; }
.guide-article li + li { margin-top:.45em; }
.guide-article li::marker { font-weight:620; color:var(--accent); }
.guide-article blockquote { border-inline-start:3px solid var(--accent); border-radius:0 10px 10px 0; padding:11px 14px; font-size:.91em; background:var(--accent-soft); }
.guide-article blockquote p:first-child { margin-top:0; }
.guide-article code { font-size:.88em; padding:.12em .28em; border-radius:5px; background:var(--panel); color:#ffd5b8; }
.guide-article pre { font-size:.92em; border:1px solid var(--line); border-radius:12px; padding:14px; overflow:auto; background:var(--panel); }
.guide-article pre code { padding:0; }
.guide-value { margin-top:.65rem; display:flex; align-items:center; gap:8px; padding:8px 6px 8px 12px; background:var(--panel); border:1px solid var(--line); border-radius:12px; }
.guide-article .guide-value code { flex:1; min-width:0; font-size:.8rem; padding:0; line-height:1.55; user-select:all; -webkit-user-select:all; }
.guide-copy { flex:none; width:5.2rem; min-height:44px; font-size:.8rem; font-weight:600; color:var(--accent); border-radius:9px; background:var(--accent-soft); }
.guide-copy:disabled { color:var(--mint); opacity:1; }
.guide-article p:has(> .guide-shot) { display:flex; gap:10px; justify-content:center; align-items:start; margin-block:18px; }
.guide-shot { position:relative; cursor:zoom-in; flex:0 1 226px; min-width:0; border-radius:13px; overflow:hidden; border:1px solid var(--line); background:var(--panel); text-align:center; }
.guide-shot img { width:100%; height:auto; aspect-ratio:402/874; }
.guide-shot span { display:block; padding:7px 0; color:var(--accent); font-size:.78rem; border-top:1px solid var(--line); }
.app-dialog.guide-zoom { width:min(94vw,470px); max-width:94vw; max-height:95dvh; margin:auto; border-radius:20px; }
.app-dialog.guide-zoom section { padding:0; }
.app-dialog.guide-zoom .dialog-heading { padding:7px 10px 7px 16px; position:sticky; background:var(--panel); top:0; z-index:1; align-items:center; margin:0; }
.app-dialog.guide-zoom h2 { font:570 .91rem/1.3 system-ui,sans-serif; }
.app-dialog.guide-zoom img { width:100%; height:auto; }
@media(min-width:760px) {
  .handbook { padding-top:26px; }
  .guide-groups { grid-template-columns:repeat(2,minmax(0,1fr)); align-items:start; gap:24px; }
  .guide-groups section:first-child.guide-intro { grid-column:1 / -1; }
  .guide-layout:has(.guide-outline) { grid-template-columns:minmax(0,1fr) 174px; }
  .guide-outline { display:grid; grid-column:2; grid-row:1; position:sticky; top:76px; padding-left:17px; border-left:1px solid var(--line); }
  .guide-outline p { margin-bottom:7px; }
  .guide-outline a { color:var(--muted); font-size:.81rem; line-height:1.38; padding:7px 0; }
  .guide-outline a:hover { color:var(--accent); }
}
</style>
