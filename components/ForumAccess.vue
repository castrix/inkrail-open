<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef } from 'vue'
import { forumGuidance, type ForumManifest, type ForumResponse, type ForumStatus } from '~/shared/utils/forum'

const props = defineProps<{ manifest: ForumManifest }>()
const username = useTemplateRef<HTMLInputElement>('username')
const password = useTemplateRef<HTMLInputElement>('password')
const message = useTemplateRef<HTMLElement>('message')
const reveal = ref(false)
const pending = ref(''), status = ref<ForumStatus | 'owner'>(), confirming = ref(false)
const host = computed(() => new URL(props.manifest.baseUrl).host)
const route = useRoute()
const secure = ref(true)
onMounted(() => { secure.value = window.isSecureContext })
function showSession() {
  const target = document.getElementById('browser-sessions')
  target?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  target?.querySelector<HTMLButtonElement>('.session-controls button')?.focus({ preventScroll: true })
}
async function account(action: 'connect' | 'check' | 'disconnect') {
  if (pending.value) return
  // Safari can autofill either field without firing an input event.
  // Read the actual controls once, only on explicit submit.
  const body = action === 'connect'
    ? { action, username: username.value?.value.trim(), password: password.value?.value }
    : { action }
  if (action === 'connect' && (!body.username || !body.password)) {
    const field = !body.username ? username.value : password.value
    field?.focus()
    return
  }
  pending.value = action
  if (password.value) password.value.value = ''
  reveal.value = false
  try {
    const result: ForumResponse = await $fetch('/api/extensions/' + props.manifest.id + '/threads', { method: 'POST', body, retry: 0 })
    status.value = result.status === 'ok' && action === 'disconnect' ? 'signed_out' : result.status
    if (result.status === 'ok' && username.value) username.value.value = ''
    if (action !== 'check' || result.status === 'ok') void refreshNuxtData('source-browser-sessions')
  } catch (e: any) {
    status.value = e.statusCode === 401 ? 'owner' : 'unavailable'
  } finally {
    pending.value = ''
    confirming.value = false
    if (action === 'connect') {
      await nextTick()
      message.value?.scrollIntoView({ block:'nearest' })
    }
  }
}
</script>

<template>
  <section class="account" :aria-busy="!!pending" aria-label="Forum account">
    <div class="flex items-center justify-between gap-2">
      <h3 class="flex items-center gap-2 text-sm font-semibold"><ActionIcon name="lock" class="text-gold" /> {{ host }}</h3>
      <button class="account-link" :disabled="!!pending" @click="account('check')"><ActionIcon name="retry" />{{ pending === 'check' ? 'Checking…' : 'Check sign-in' }}</button>
    </div>
    <p v-if="status && !pending" ref="message" role="status" class="message" :class="{ connected: status === 'ok' }">
      <template v-if="status === 'close_browser'">Finish signing in on the PC, or close the browser and try again here.</template>
      <template v-else-if="status === 'verification'">Finish the check in the browser. If you see a blank sign-in form, come back here and enter your password again.</template>
      <template v-else>{{ forumGuidance[status] }}</template>
      <NuxtLink v-if="status === 'owner'" class="text-gold" :to="{ path: '/login', query: { returnTo: route.fullPath } }">Owner sign-in</NuxtLink>
      <NuxtLink v-else-if="status === 'ok'" class="text-gold" :to="'/sources/' + manifest.id">View watched threads →</NuxtLink>
    </p>
    <ForumSessionAction v-if="status === 'verification'" class="my-3" :source="manifest.id" @ready="account('check')" />
    <form v-if="status !== 'ok'" class="grid gap-3" method="post" @submit.prevent="account('connect')">
      <p class="hint">Inkrail keeps the forum session on the host PC. It doesn’t save your password.</p>
      <p v-if="!secure" class="hint text-gold">This page uses HTTP. Sign in on the host PC to keep your password off the network.</p>
      <label>Username or email
        <input ref="username" class="field" required pattern=".*\S.*" maxlength="254" autocomplete="username" autocapitalize="none" spellcheck="false" :disabled="!!pending" placeholder="Forum account" />
      </label>
      <label>Password
        <span class="relative block">
          <input ref="password" class="field pr-16" required maxlength="512" autocomplete="current-password" :type="reveal ? 'text' : 'password'" :disabled="!!pending" placeholder="Forum password" />
          <button type="button" class="account-link absolute inset-y-0 right-3" :aria-pressed="reveal" @click="reveal = !reveal">{{ reveal ? 'Hide' : 'Show' }}</button>
        </span>
      </label>
      <button type="submit" class="btn btn-primary" :disabled="!!pending"><ActionIcon name="key" /> {{ pending === 'connect' ? 'Signing in…' : 'Sign in' }}</button>
      <button type="button" class="session-link" :disabled="!!pending" @click="showSession">
        <ActionIcon name="browser" />
        <span><strong>Browser sign-in</strong><small>Verify here, or use the PC to enter a password or two-step code. Choose “Stay logged in” to keep the session.</small></span>
        <ActionIcon name="down" />
      </button>
    </form>
    <button v-if="status === 'ok' || status === 'verification' || status === 'invalid_response' || status === 'close_browser'" type="button" class="account-link" :disabled="!!pending" @click="confirming = true">Disconnect this session</button>
    <AppDialog v-if="confirming" title="Disconnect this session?" @close="confirming = false">
      <p>This clears the {{ manifest.name }} login used by Inkrail on this PC. Your watched threads and other browser sessions stay intact.</p>
      <div class="mt-4 flex justify-end gap-2">
        <button class="btn btn-quiet" :disabled="!!pending" @click="confirming = false">Cancel</button>
        <button class="btn btn-danger" :disabled="!!pending" @click="account('disconnect')">Disconnect</button>
      </div>
    </AppDialog>
  </section>
</template>

<style scoped>
.account { margin-top: .8rem; padding: .45rem 0 1rem; border-block: 1px solid var(--line); }
.account label { display: grid; min-width: 0; gap: 5px; font-size: .84rem; }
.account input { min-width: 0; background: var(--bg); padding-block: .58rem; font-size: 1rem; }
.account-link { display: inline-flex; min-height: 40px; align-items: center; gap: .35rem; color: var(--accent); font-size: .81rem; font-weight: 600; }
.account-link svg { width: 16px; }
.session-link { display: flex; align-items: center; gap: .65rem; padding: .65rem; border: 1px solid var(--line); border-radius: .8rem; text-align: left; }
.session-link strong { font-size: .83rem; font-weight: 620; }
.session-link small { display: block; font-size: .77rem; line-height: 1.4; color: var(--muted); margin-top: .12rem; }
.session-link svg { color: var(--accent); flex: none; }
.session-link svg:last-child { margin-left: auto; width: 16px; }
.hint, .message { font-size: .815rem; line-height: 1.5; }
.hint:not(.text-gold) { color: var(--muted); }
.message { margin: .45rem 0 .7rem; padding: .65rem .8rem; border-radius: .75rem; background: var(--accent-soft); scroll-margin-block: 5rem; }
.message.connected { color: #a6e2cb; background: #73d5b416; }
</style>
