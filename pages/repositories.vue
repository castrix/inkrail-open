<script setup lang="ts">
import { computed, ref } from 'vue'
import { publicInkrail, repoLabel, repoPresets, repositoryUrl, type RepositoryInfo, type RepositoryList } from '~/shared/utils/repositories'

useHead({ title: 'Repositories — Inkrail' })
const { data, error, refresh } = await useLazyFetch<RepositoryList>('/api/browse/repositories', { key: 'repository-list', deep: false })
const repositories = computed<RepositoryInfo[]>(() => data.value?.items || [])
const suggestions = computed(() => repoPresets.filter(preset => !repositories.value.some(repo => repo.url === preset.index)))
const input = ref('')
const dialog = ref<'review' | 'info' | 'remove'>()
const selected = ref<RepositoryInfo>()
const busy = ref('')
const notice = ref(''), problem = ref(''), copied = ref(false)
const failures = ref<Record<string, string>>({})
const updating = ref<string[]>([])
const invalidateCatalogs = useInvalidateCatalogs()
const endpoint = '/api/extensions/repositories'
const number = new Intl.NumberFormat('en')
const amount = (repo: RepositoryInfo) => repo.kind === 'inkrail' || repo.updated || repo.count ? number.format(repo.count) + ' ' +
  (repo.kind === 'inkrail' ? (repo.count === 1 ? 'source' : 'sources') : (repo.count === 1 ? 'extension' : 'extensions')) : 'No cached listings'
function lastChecked({ updated: time, count }: RepositoryInfo) {
  if (!time) return count ? 'Catalog saved' : 'Not checked yet'
  const date = new Date(time)
  const today = date.toDateString() === new Date().toDateString()
  const stamp = new Intl.DateTimeFormat('en-GB', today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' })
  return 'Checked ' + stamp.format(date)
}
function show(repo: RepositoryInfo, screen: 'review' | 'info' | 'remove') {
  selected.value = repo
  copied.value = false
  problem.value = ''
  notice.value = ''
  dialog.value = screen
}
function close() {
  if (busy.value) return
  dialog.value = undefined
  problem.value = ''
}
function message(e: any) {
  return e.data?.data?.message || e.data?.statusMessage || e.message || 'Please try again.'
}
async function inspect(value: string) {
  if (busy.value) return
  busy.value = 'inspect'
  input.value = value
  problem.value = ''
  notice.value = ''
  try {
    const url = repositoryUrl(value)
    if (repositories.value.some(repo => repo.url === url)) throw new Error('This repository is already connected.')
    const preview = await $fetch<RepositoryInfo>(endpoint, { method: 'POST', body: { action: 'inspect', url } })
    show(preview, 'review')
  } catch (err) { problem.value = message(err) }
  finally { busy.value = '' }
}
async function reload() {
  invalidateCatalogs()
  clearNuxtData('browse-summary')
  await refresh()
}
async function confirm() {
  const repo = selected.value
  if (busy.value || !repo) return
  const add = dialog.value === 'review'
  busy.value = add ? 'add' : 'remove'
  problem.value = ''
  try {
    const body = add ? { action: 'add', kind: repo.kind, url: repo.url, fingerprint: repo.fingerprint, trusted: true }
      : { action: 'remove', kind: repo.kind, id: repo.id }
    await $fetch(endpoint, { method: 'POST', body })
    await reload()
    dialog.value = undefined
    delete failures.value[repo.id]
    if (add) input.value = ''
    notice.value = repo.name + (add ? ' added. Its catalog is available in Browse.' : ' disconnected. Installed sources stay in Browse.')
  } catch (err) { problem.value = message(err) }
  finally { busy.value = '' }
}
async function update(list: RepositoryInfo[]) {
  if (busy.value || !list.length) return
  busy.value = 'update'
  problem.value = ''
  notice.value = ''
  updating.value = list.map(r => r.id)
  const waiting = [...list]
  let completed = 0
  async function worker() {
    while (waiting.length) {
      const repo = waiting.shift()!
      delete failures.value[repo.id]
      try {
        await $fetch(endpoint, { method: 'POST', body: { action: 'refresh', kind: repo.kind, id: repo.id } })
        completed++
      } catch (err) { failures.value[repo.id] = message(err) }
      finally { updating.value = updating.value.filter(id => id !== repo.id) }
    }
  }
  try {
    await Promise.all([worker(), worker(), worker()])
    await reload()
    if (completed === list.length) notice.value = list.length > 1 ? 'All catalogs updated.' : list[0].name + ' updated.'
  } finally { busy.value = '' }
}
async function copyUrl(url: string) {
  try { await navigator.clipboard.writeText(url); copied.value = true }
  catch { problem.value = 'Select and copy the address above.' }
}
</script>
<template>
  <div class="repo-page">
    <NuxtLink class="repo-back" to="/extensions"><ActionIcon name="back" /> Extensions</NuxtLink>
    <h1>Repositories</h1>
    <p v-if="error" class="repo-error" role="alert">Could not load repositories. <button @click="refresh()">Retry</button></p>
    <template v-if="!data && !error">
      <div aria-busy="true" role="status" aria-label="Loading repositories">
        <LoadingSkeleton variant="line" class="repo-form-loading" />
        <LoadingSkeleton variant="line" class="repo-heading-loading" />
        <div v-for="n in 2" :key="n" class="repo-card repo-loading"><LoadingSkeleton variant="rows" :count="1" /></div>
      </div>
    </template>
    <template v-if="data">
      <form v-if="data.owner" class="repo-form" @submit.prevent="inspect(input)">
        <div class="repo-entry">
          <label><span class="sr-only">Repository URL</span>
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M9 15l6-6M10 7l3-3a5 5 0 0 1 7 7l-3 3M14 17l-3 3a5 5 0 0 1-7-7l3-3"/></svg>
            <input v-model="input" maxlength="4096" type="text" inputmode="url" enterkeyhint="go" autocapitalize="off" autocomplete="off" autocorrect="off" :spellcheck="false"
              placeholder="Repository URL" aria-describedby="repo-help" :disabled="!!busy" @input="problem = ''; notice = ''" />
          </label>
          <button class="btn btn-primary" aria-label="Add repository" :disabled="!!busy || !input.trim()">
            <ActionIcon v-if="busy !== 'inspect'" name="plus" />{{ busy === 'inspect' ? 'Checking…' : 'Add' }}
          </button>
        </div>
        <p id="repo-help">Tachiyomi or Inkrail index. <NuxtLink to="/docs/browse#optional-repository-example">See example</NuxtLink></p>
        <div v-if="suggestions.length" class="repo-presets">
          <button v-for="preset in suggestions" :key="preset.kind" type="button" :disabled="!!busy" @click="inspect(preset.index)">
            <ActionIcon name="plus" /> {{ preset.name }}
          </button>
        </div>
      </form>
      <div v-else class="repo-locked">
        <p>Sign in as the owner to add, update or delete repositories.</p>
        <NuxtLink class="btn btn-primary" :to="{path:'/login', query:{returnTo:'/repositories'}}">Owner sign-in</NuxtLink>
      </div>
      <p v-if="problem && !dialog" role="alert" class="repo-error">{{ problem }}</p>
      <section aria-labelledby="connected-repos">
        <header class="repo-heading">
          <h2 id="connected-repos">Connected <span>{{ repositories.length }}</span></h2>
          <button v-if="data.owner && repositories.length > 1" :disabled="!!busy" @click="update(repositories)">
            <ActionIcon name="retry" />{{ busy === 'update' && updating.length > 1 ? 'Updating…' : 'Update all' }}
          </button>
        </header>
        <p v-if="!repositories.length" class="repo-empty">{{ data.owner ? 'Paste a link above or choose a suggested repository.' : 'No repositories connected.' }}</p>
        <article v-for="repo in repositories" :key="repo.id" :aria-label="repo.name" class="repo-card">
          <button class="repo-identity" :aria-label="repo.name + ' details'" :disabled="!data.owner || !!busy" @click="show(repo, 'info')">
            <img v-if="repo.id === publicInkrail.fingerprint" src="/icon.svg?v=ink2" width="42" height="42" alt="" />
            <span v-else class="repo-icon" :class="repo.kind" aria-hidden="true">{{ repo.kind === 'tachiyomi' ? repo.badge.slice(0, 3) : repo.name.slice(0, 2) }}</span>
            <span class="repo-name">
              <strong dir="auto">{{ repo.name }}</strong>
              <small>{{ repoLabel(repo.kind) }} · {{ amount(repo) }}</small>
            </span>
            <ActionIcon v-if="data.owner" name="next" />
          </button>
          <div class="repo-actions">
            <NuxtLink v-if="repo.updates" class="repo-updates" :to="{ path:'/extensions', query:{ repo:repo.id } }">{{ repo.updates }} {{ repo.updates === 1 ? 'update' : 'updates' }}</NuxtLink>
            <span v-else>{{ lastChecked(repo) }}</span>
            <template v-if="data.owner">
              <button :disabled="!!busy" :aria-label="'Update ' + repo.name" @click="update([repo])">
                <ActionIcon name="retry" /> {{ updating.includes(repo.id) ? 'Updating…' : 'Update' }}
              </button>
              <button class="repo-delete" :disabled="!!busy" :aria-label="'Delete ' + repo.name" @click="show(repo, 'remove')">
                <ActionIcon name="remove" /> Delete
              </button>
            </template>
          </div>
          <p v-if="failures[repo.id]" class="repo-error" role="alert">{{ failures[repo.id] }} Saved listings are unchanged.</p>
        </article>
        <p v-if="notice" role="status" class="repo-notice">{{ notice }}</p>
      </section>
    </template>

    <AppDialog v-if="selected && dialog" :key="dialog" :title="dialog === 'review' ? 'Review repository' : dialog === 'remove' ? 'Delete repository?' : 'Repository details'" @close="close">
      <div class="repo-sheet">
        <div class="repo-name"><strong dir="auto">{{ selected.name }}</strong><small>{{ repoLabel(selected.kind) }} · {{ amount(selected) }}</small></div>
        <template v-if="dialog === 'remove'">
          <p class="repo-kept"><ActionIcon name="check" /> Installed sources stay in Browse.</p>
          <p>Only the catalog and its update checks will be removed. Your settings, library, downloads and reading progress will stay on this PC.</p>
        </template>
        <template v-else>
          <div class="repo-address">
            <div><span>Index URL</span><button :disabled="!!busy" @click="copyUrl(selected.url)">{{ copied ? 'Copied' : 'Copy' }}</button></div>
            <code>{{ selected.url }}</code>
          </div>
          <div class="repo-address">
            <span>Publisher SHA-256</span>
            <code>{{ selected.fingerprint }}</code>
          </div>
          <p v-if="dialog === 'review'">Check the fingerprint with the publisher. Extensions you install can run code on this PC.</p>
          <NuxtLink v-else class="btn btn-quiet" :to="{ path:'/extensions', query:{ repo:selected.id } }">View in Browse <ActionIcon name="next" /></NuxtLink>
        </template>
        <p v-if="problem" role="alert" class="repo-error">{{ problem }}</p>
        <div v-if="dialog !== 'info'" class="repo-confirm">
          <button :disabled="!!busy" class="btn btn-quiet" @click="close">Cancel</button>
          <button :disabled="!!busy" class="btn" :class="dialog === 'remove' ? 'btn-danger' : 'btn-primary'" @click="confirm">
            {{ dialog === 'remove' ? busy ? 'Deleting…' : 'Delete repository' : busy ? 'Adding…' : 'Trust and add' }}
          </button>
        </div>
      </div>
    </AppDialog>
  </div>
</template>
<style scoped>
.repo-page { max-width:680px; margin-inline:auto; padding:4px 16px 40px; }
.repo-page h1 { font:710 clamp(1.7rem,7.4vw,2rem)/1.15 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif; letter-spacing:-.045em; }
.repo-back, .repo-heading button, .repo-actions button, .repo-presets button, .repo-address button, .repo-updates { display:inline-flex; align-items:center; justify-content:center; gap:5px; color:var(--accent); min-height:44px; font-size:.86rem; font-weight:600; }
.repo-back { margin-left:-4px; font-weight:500; }
.repo-form, .repo-locked, .repo-form-loading { margin-top:18px; min-height:72px; }
.repo-entry, .repo-entry label, .repo-heading, .repo-actions, .repo-identity, .repo-confirm, .repo-address > div { display:flex; align-items:center; min-width:0; gap:10px; }
.repo-entry label { flex:1; min-height:46px; border-radius:13px; padding:0 12px; border:1px solid var(--line); background:var(--panel); color:var(--muted); }
.repo-entry label:focus-within { border-color:var(--accent); box-shadow:0 0 0 2px var(--accent-soft); }
.repo-entry input { padding:0; min-width:0; width:100%; font-size:16px; height:44px; color:var(--text); background:none; outline:none !important; }
.repo-entry svg { flex:none; }
.repo-entry .btn { gap:5px; min-height:46px; padding:0 15px; border-radius:13px; }
.repo-entry .btn svg { stroke-width:2.5; }
#repo-help, .repo-sheet p, .repo-locked p, .repo-empty { color:var(--muted); font-size:.83rem; line-height:1.45; }
#repo-help { margin:7px 0 0 2px; }
#repo-help a { color:var(--accent); text-underline-offset:3px; text-decoration:underline; }
.repo-presets { display:flex; flex-wrap:wrap; gap:0 16px; }
.repo-locked .btn { margin-top:10px; }
.repo-heading, .repo-heading-loading { justify-content:space-between; margin-top:18px; min-height:46px; }
.repo-heading h2 { font-size:.96rem; font-weight:600; }
.repo-heading h2 span { color:var(--muted); font-size:.82rem; margin-left:5px; font-variant-numeric:tabular-nums; }
.repo-card { background:var(--panel); border:1px solid var(--line); border-radius:17px; padding:0 14px; }
.repo-card + .repo-card { margin-top:12px; }
.repo-identity { gap:12px; width:100%; min-height:76px; text-align:left; padding-block:12px; }
.repo-identity:disabled { opacity:1; }
.repo-identity > svg { color:var(--muted); }
.repo-name { display:grid; gap:3px; flex:1; min-width:0; }
.repo-name strong { font-size:1rem; line-height:1.3; font-weight:650; overflow-wrap:anywhere; }
.repo-name small { color:var(--muted); font-size:.8rem; line-height:1.35; }
.repo-icon, .repo-identity img { flex:none; width:42px; height:42px; }
.repo-icon { display:grid; place-content:center; font-size:.94rem; letter-spacing:-.04em; font-weight:750; border-radius:12px; text-transform:uppercase; color:var(--accent); background:#ffab8919; box-shadow:inset 0 0 0 1px #ffab8940; }
.repo-icon.tachiyomi { color:#dee6ff; background:linear-gradient(145deg,#526caa,#393a71); box-shadow:inset 0 0 0 1px #93acfa50; }
.repo-actions { min-height:49px; border-top:1px solid var(--line); gap:16px; }
.repo-actions > :first-child { margin-right:auto; font-size:.77rem; line-height:1.25; font-variant-numeric:tabular-nums; }
.repo-actions > span { color:var(--muted); }
.repo-actions svg, .repo-heading svg { font-size:1.15em; flex:none; }
.repo-actions .repo-delete { color:#ffaaa4; }
.repo-actions .repo-updates, .repo-notice { color:#93e7c9; }
.repo-error, .repo-notice { font-size:.86rem; overflow-wrap:anywhere; padding-block:10px; }
.repo-error { color:#ffaaa4; }
.repo-loading { height:127px; overflow:hidden; }
.repo-sheet { display:grid; gap:15px; }
.repo-sheet .repo-kept { display:flex; align-items:center; gap:6px; color:#93e7c9; font-weight:600; }
.repo-kept svg { flex:none; }
.repo-sheet .repo-address { display:grid; gap:4px; min-width:0; }
.repo-address > div { justify-content:space-between; }
.repo-address span { font-size:.8rem; font-weight:600; color:var(--muted); }
.repo-address code { user-select:all; overflow-wrap:anywhere; font-size:.8rem; line-height:1.5; }
.repo-confirm { justify-content:flex-end; flex-wrap:wrap; }
@media(max-width:360px) {
  .repo-page { padding-inline:12px; }
  .repo-card { padding-inline:11px; }
  .repo-actions { gap:10px; }
  .repo-actions button { font-size:.8rem; }
  .repo-entry .btn { padding-inline:12px; }
}
@media (hover:hover) and (pointer:fine) {
  .repo-page button:enabled:hover, .repo-page a:hover { text-decoration:underline; text-underline-offset:4px; }
  .repo-identity:enabled:hover .repo-name strong { color:var(--accent); }
}
</style>
