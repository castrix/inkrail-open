<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { archiveCookieByteLimit, archiveSocialSignIns, type ArchiveSocialSignIn } from '~/shared/utils/archive-social-sign-in'

type Session = { imported: boolean, revision: string | null, supported: boolean }
const props = defineProps<{ initialSite: ArchiveSocialSignIn }>()
const emit = defineEmits<{ close: [], locked: [] }>()
const site = ref(props.initialSite)
const provider = computed(() => archiveSocialSignIns[site.value])
const session = ref<Session>()
const checking = ref(false)
const operation = ref<'import' | 'clear' | 'open' | 'read' | ''>('')
const step = ref<'overview' | 'choose' | 'paste' | 'ready' | 'confirm' | 'remove' | 'signin'>('overview')
const atHome = computed(() => step.value === (session.value?.imported ? 'overview' : 'choose'))
const heading = computed(() => {
  if (step.value === 'signin') return 'Sign in to ' + provider.value.label
  if (checking.value || !session.value || step.value === 'overview') return provider.value.label + ' downloads'
  if (step.value === 'remove') return 'Remove cookies'
  return session.value.imported ? 'Replace cookies' : 'Import cookies'
})
const input = ref<HTMLInputElement>()
const pasteBox = ref<HTMLTextAreaElement>()
const staged = ref('')
const notice = ref('')
const problem = ref('')
const secure = ref(false)
const endpoint = '/api/archives/social-sign-in'
// Only a description is reactive. The import is never put into Nuxt state,
// form history, a URL or the clipboard by the application.
let contents = ''
let generation = 0

function reset() {
  contents = ''
  staged.value = ''
  notice.value = ''
  problem.value = ''
  step.value = session.value?.imported ? 'overview' : 'choose'
  if (input.value) input.value.value = ''
}
function toggleSignIn() {
  const opening = step.value !== 'signin'
  reset()
  if (opening) step.value = 'signin'
}
async function check(target: ArchiveSocialSignIn) {
  const turn = ++generation
  site.value = target
  session.value = undefined
  reset()
  checking.value = true
  try {
    const result: Session = await $fetch(endpoint, { method: 'POST', body: { action: 'status', site: target }, retry: 0 })
    if (turn !== generation) return
    session.value = result
    reset()
  } catch (error: any) {
    if (turn !== generation) return
    if (error.statusCode === 401) return emit('locked')
    problem.value = 'Could not check saved cookies. Try again before making changes.'
  } finally { if (turn === generation) checking.value = false }
}
onMounted(() => { secure.value = window.isSecureContext; void check(site.value) })
onBeforeUnmount(() => { generation++; contents = '' })

function stage(text: string, label: string) {
  contents = ''
  notice.value = ''
  problem.value = ''
  if (!text.trim()) { problem.value = 'Choose a non-empty file or paste its contents.'; return }
  if (new TextEncoder().encode(text).length > archiveCookieByteLimit) { problem.value = 'Choose a file up to 512 KB.'; return }
  if (!/^# (?:Netscape )?HTTP Cookie File\r?\n/.test(text.trimStart())) {
    problem.value = 'Use Netscape cookies.txt format, including the first line.'
    return
  }
  contents = text
  staged.value = label
  step.value = 'ready'
}
async function readFile() {
  const file = input.value?.files?.[0]
  if (!file || operation.value) return
  if (input.value) input.value.value = ''
  if (file.size > archiveCookieByteLimit) { problem.value = 'Choose a file up to 512 KB.'; return }
  const turn = generation
  operation.value = 'read'
  try {
    const text = await file.text()
    if (turn === generation) stage(text, file.name)
  } catch { problem.value = 'Could not open the file. Try pasting its contents.' }
  finally { operation.value = '' }
}
async function showPaste() {
  reset()
  step.value = 'paste'
  await nextTick()
  pasteBox.value?.focus({ preventScroll: true })
}
function paste(event: ClipboardEvent) {
  if (!event.clipboardData) return
  event.preventDefault()
  stage(event.clipboardData.getData('text/plain'), 'Pasted cookies.txt')
}
function manualInput(event: Event) {
  const field = event.target as HTMLTextAreaElement
  const value = field.value
  field.value = ''
  if (value) stage(value, 'Pasted cookies.txt')
}
async function act(action: 'import' | 'clear' | 'open') {
  if (operation.value || !session.value) return
  if (action === 'import' && (!contents || (session.value.imported && step.value !== 'confirm'))) return
  if (action === 'clear' && step.value !== 'remove') return
  operation.value = action
  problem.value = notice.value = ''
  const target = site.value
  try {
    if (action === 'open') {
      await $fetch(endpoint, { method: 'POST', body: { site: target, action }, retry: 0 })
      notice.value = 'Finish signing in to ' + provider.value.label + ' on the host PC.'
      return
    }
    const body = { site: target, action, revision: session.value.revision, ...(action === 'import' ? { cookies: contents } : {}) }
    session.value = await $fetch(endpoint, { method: 'POST', body, retry: 0 })
    reset()
    notice.value = provider.value.label + (action === 'clear' ? ' cookies removed.' : ' cookies saved for downloads.')
  } catch (error: any) {
    if (error.statusCode === 401) return emit('locked')
    if (action !== 'open') {
      reset()
      if (error.statusCode === 409 || !error.statusCode || error.statusCode >= 500) await check(target)
    }
    problem.value = error.data?.statusMessage || 'Could not complete this action. Check your connection and try again.'
  } finally { operation.value = '' }
}
</script>

<template>
  <AppDialog title="Session cookies" class="cookies-dialog" @close="!operation && emit('close')">
    <div class="providers" role="group" aria-label="Social platform">
      <button v-for="(item, id) in archiveSocialSignIns" :key="id" type="button" :aria-pressed="id === site"
        :disabled="!!operation" :aria-label="id === 'x' ? 'X (Twitter)' : item.label" @click="id !== site && check(id)">
        <ArchiveMark :site="id" />{{ id === 'x' ? 'Twitter' : item.label }}
      </button>
    </div>
    <section class="cookie-panel" :aria-busy="checking || !!operation">
      <div class="session-heading">
        <h3>{{ heading }}</h3>
        <span v-if="checking" role="status">Checking…</span>
        <span v-else-if="session" :class="{ saved: session.imported }" role="status">
          <ActionIcon v-if="session.imported" name="check" />{{ session.imported ? 'Saved' : 'Not saved' }}
        </span>
      </div>
      <div class="session-message">
        <LoadingSkeleton v-if="checking" label="Checking saved cookies" variant="line" />
        <p v-else-if="problem" class="problem" role="alert">{{ problem }}</p>
        <p v-else-if="notice" class="success" role="status">{{ notice }}</p>
        <template v-else-if="session">
          <p v-if="step === 'signin'">Browser sign-in is separate. Import cookies.txt to use that session for downloads.</p>
          <p v-else-if="step === 'remove'">Remove saved {{ provider.label }} cookies? Future downloads will use public access.</p>
          <p v-else-if="step === 'confirm'">Replace saved {{ provider.label }} cookies for future downloads?</p>
          <p v-else-if="!session.supported">Cookie storage requires a Windows host.</p>
          <p v-else-if="!secure">To import cookies, <NuxtLink class="text-gold underline" to="/https">open Inkrail over HTTPS</NuxtLink> or use localhost on the host PC.</p>
          <p v-else-if="step === 'overview'">Replace the saved {{ provider.label }} cookies if a post asks you to sign in again.</p>
          <div v-else-if="step === 'ready'" class="file-ready">
            <ActionIcon name="folder" /><span dir="auto" :title="staged">{{ staged }}</span>
            <button aria-label="Discard selected cookies" :disabled="!!operation" @click="reset"><ActionIcon name="clear" /></button>
          </div>
          <p v-else>Use your own <strong>{{ provider.label }}</strong> cookies.txt file in Netscape format, up to 512 KB.</p>
        </template>
      </div>
      <div class="choices">
        <LoadingSkeleton v-if="checking" label="Loading actions" variant="line" />
        <button v-else-if="!session" class="btn btn-quiet" @click="check(site)"><ActionIcon name="retry" />Retry</button>
        <template v-else-if="step === 'signin'">
          <a class="btn btn-quiet" :href="provider.url" target="_blank" rel="noopener noreferrer" aria-label="Sign in on this device"><ActionIcon name="external" />This device</a>
          <button class="btn btn-quiet" aria-label="Sign in on host PC" :disabled="!!operation" @click="act('open')"><ActionIcon name="device" />{{ operation === 'open' ? 'Opening…' : 'Host PC' }}</button>
        </template>
        <template v-else-if="step === 'remove' || step === 'confirm'">
          <button class="btn btn-quiet" :disabled="!!operation" @click="reset">Cancel</button>
          <button v-if="step === 'remove'" class="btn btn-danger" :disabled="!!operation" @click="act('clear')">{{ operation ? 'Removing…' : 'Confirm removal' }}</button>
          <button v-else class="btn btn-primary" :disabled="!!operation" @click="act('import')">{{ operation ? 'Saving…' : 'Confirm replacement' }}</button>
        </template>
        <template v-else-if="step === 'overview'">
          <button class="btn btn-quiet" :disabled="!!operation || !secure || !session.supported" @click="reset(); step = 'choose'"><ActionIcon name="restore" />Replace cookies</button>
          <button class="remove" :disabled="!!operation" @click="reset(); step = 'remove'"><ActionIcon name="trash" />Remove</button>
        </template>
        <template v-else-if="secure && session.supported">
          <button v-if="step === 'ready'" class="btn btn-primary" :disabled="!!operation" @click="session.imported ? step = 'confirm' : act('import')">
            <ActionIcon name="lock" />{{ operation === 'import' ? 'Saving…' : session.imported ? 'Replace cookies' : 'Import cookies' }}
          </button>
          <textarea v-else-if="step === 'paste'" ref="pasteBox" class="field" aria-label="Paste cookies.txt contents" autocomplete="off" autocorrect="off"
            autocapitalize="none" :spellcheck="false" rows="1" placeholder="Paste the full contents here" @paste="paste" @input="manualInput" />
          <template v-else>
            <input ref="input" type="file" hidden accept=".txt,text/plain" aria-label="Choose cookies.txt file" @change="readFile" />
            <button class="btn btn-primary" :disabled="!!operation" @click="input?.click()"><ActionIcon name="folder" />{{ operation === 'read' ? 'Reading…' : 'Choose cookies.txt' }}</button>
            <button class="btn btn-quiet" :disabled="!!operation" @click="showPaste"><ActionIcon name="copy" />Paste text</button>
          </template>
        </template>
        <NuxtLink v-else-if="!secure" class="btn btn-quiet" to="/https">Open HTTPS settings</NuxtLink>
      </div>
    </section>
    <p class="privacy"><ActionIcon name="lock" />Inkrail encrypts cookies on the host PC and never shows them again. Saved sessions can expire.</p>
    <div class="browser-links">
      <button v-if="atHome || checking || !session || step === 'signin'" :disabled="!session || !!operation" @click="toggleSignIn">
        <template v-if="step === 'signin'"><ActionIcon name="back" />Back to cookies</template>
        <template v-else>Sign in to {{ provider.label }} <ActionIcon name="next" class="next" /></template>
      </button>
      <p v-else-if="step === 'confirm' || step === 'remove'">Other sessions will stay unchanged.</p>
      <button v-else class="cancel-link" :disabled="!!operation" @click="reset">{{ step === 'choose' ? 'Keep saved cookies' : 'Cancel' }}</button>
    </div>
  </AppDialog>
</template>

<style scoped>
.providers { display:flex; padding:4px; background:var(--bg); border-radius:14px; gap:3px; }
.providers button { display:flex; flex:1 1 auto; align-items:center; justify-content:center; min-height:44px; gap:7px; font-size:.87rem; color:var(--muted); font-weight:550; border-radius:10px; }
.providers .archive-mark { font-size:19px; background:transparent; }
.providers button[aria-pressed=true] { background:var(--panel-soft); color:var(--text); box-shadow:inset 0 0 0 1px var(--line); }
.cookie-panel { margin-top:20px; display:grid; grid-template-columns:minmax(0,1fr); gap:12px; }
/* Keep the same slots for status, instructions and actions in every step. */
.session-heading { display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:1.8rem; }
.session-heading h3 { font-size:1rem; font-weight:620; }
.session-heading span { display:inline-flex; gap:4px; flex:none; align-items:center; justify-content:center; min-width:5.6rem; border-radius:20px; padding:4px 9px; background:#ffffff0d; color:var(--muted); font-size:.77rem; font-weight:550; }
.session-heading .saved { background:#80ebbe16; color:#99dfc7; }
p, .session-message { color:var(--muted); font-size:.88rem; line-height:1.48; text-wrap:pretty; }
.session-message { height:max(44px, 2.96em); overflow:auto; }
.session-message .loading-skeleton { padding-top:5px; }
strong { color:var(--text); font-weight:550; }
.choices { display:flex; gap:8px; min-height:44px; }
.choices .btn, .choices .loading-skeleton { flex:auto; min-width:0; }
.choices :deep(.sk-line) { height:44px; border-radius:12px; }
.cookies-dialog .btn, .remove { min-height:44px; font-size:.875rem; padding:8px 12px; line-height:1.3; }
.remove, .file-ready button { display:inline-flex; align-items:center; justify-content:center; gap:6px; color:#ffb39e; border-radius:10px; min-height:44px; }
.file-ready { display:flex; align-items:center; gap:10px; padding-left:14px; box-shadow:inset 0 0 0 1px var(--line); background:var(--bg); border-radius:12px; color:var(--accent); }
.file-ready span { color:var(--text); font-size:.9rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.file-ready button { width:44px; margin-left:auto; flex:none; color:var(--muted); font-size:18px; }
.cookies-dialog .choices textarea.field { background:var(--bg); resize:none; min-height:44px; height:44px; margin:0; padding:9px 12px; line-height:24px; }
.privacy { margin-top:16px; display:flex; gap:9px; font-size:.79rem; }
.privacy svg { margin-top:1px; font-size:16px; color:var(--accent); }
.success { color:#9bdac2; }
.problem { color:#ffb39e; }
.browser-links { margin-top:18px; border-top:1px solid var(--line); display:grid; align-items:center; min-height:45px; }
.browser-links button { display:flex; gap:6px; align-items:center; font-weight:550; font-size:.88rem; }
.browser-links svg { color:var(--muted); }
.browser-links .next { margin-left:auto; }
.browser-links .cancel-link { justify-content:center; color:var(--accent); }
@media (max-width:479px) {
  .providers button { gap:4px; font-size:.8rem; }
  .providers .archive-mark { font-size:17px; }
  .cookies-dialog .btn, .remove { font-size:.8rem; padding:7px 9px; }
  .session-heading h3 { font-size:.94rem; }
  .cookie-panel { margin-top:15px; }
  .privacy { margin-top:12px; }
  .browser-links { margin-top:13px; }
}
@media (max-width:374px) {
  .providers button { flex:1; flex-direction:column; min-height:55px; gap:2px; font-size:.72rem; }
  .choices { gap:5px; }
  .session-message { height:4.44em; }
}
@media (hover:hover) and (pointer:fine) {
  .providers button:hover, .browser-links button:hover, .file-ready button:hover { color:var(--accent); }
  .remove:hover { background:var(--accent-soft); }
}
@media (prefers-reduced-motion:no-preference) {
  .choices > *, .providers button, .cookie-panel .btn { transition:transform 140ms cubic-bezier(.23,1,.32,1),background-color 150ms, border-color 150ms; }
  .choices > :active:not(:disabled), .providers button:active:not(:disabled), .cookie-panel .btn:active:not(:disabled) { transform:scale(.97); }
}
</style>
