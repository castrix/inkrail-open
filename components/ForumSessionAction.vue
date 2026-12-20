<script setup lang="ts">
import type { BrowserSession, SessionSettings, SessionSource } from '~/shared/utils/browser-sessions'

const props = defineProps<{ source: string, unavailable?: boolean }>()
const emit = defineEmits<{ ready: [] }>()
const source = shallowRef<SessionSource>()
const session = shallowRef<BrowserSession>()
const dialog = useTemplateRef('dialog')
const showing = ref(false)
const busy = ref(''), problem = ref('')
const path = computed(() => '/api/sources/' + encodeURIComponent(props.source) + '/browser')
const settings = computed(() => ({ path:'/extension-settings', query:{ source:props.source, from:'sources' } }))
let owned = false, mounted = true, finishPending = false
onMounted(async () => {
  // Discover permissions only on a failed read. Never open a tab just to check.
  try {
    const list = await $fetch('/api/browser/sessions', { retry:0 }) as SessionSettings
    if (mounted && list.owner && list.canControl)
      source.value = list.sources.find(s => s.id === props.source && s.enabled && s.verificationView && !s.parent && s.engine === 'Windows WebView2')
  } catch { /* Source settings and retry remain usable. */ }
})
onBeforeUnmount(() => { mounted = false })

function dismiss() {
  showing.value = false
  owned = false
  finishPending = false
  // The view lease ends on unmount. Only an explicit finish or a successful
  // check in a tab opened here may close the forum window.
}
async function manage(action:'status'|'open'|'close'|'pc') {
  if (busy.value) {
    if (busy.value === 'status' && action === 'close') finishPending = true
    return
  }
  if (!mounted || !source.value) return
  busy.value = action
  problem.value = ''
  try {
    if (action === 'pc') {
      await $fetch(path.value, {method:'POST',body:{action:'open'},retry:0})
      dismiss()
      return
    }
    if (action === 'open') {
      showing.value = true
      session.value = undefined
      const current = await $fetch(path.value, {retry:0}) as BrowserSession
      if (!mounted || !showing.value) return
      if (current.canClose) session.value = current
      else {
        await nextTick()
        if (!mounted || !showing.value) return
        const viewport = dialog.value?.viewport() || {width:400, height:640}
        session.value = await $fetch(path.value, {method:'POST', body:{action,viewport}, retry:0}) as BrowserSession
        owned = showing.value && session.value.canClose
      }
    } else if (action === 'status') {
      session.value = await $fetch(path.value, {retry:0}) as BrowserSession
    }
    if (!mounted || !showing.value) return
    const ready = session.value?.status === 'READY'
    if (action === 'close' || finishPending || ready && owned) {
      const signedOut = session.value?.forumIssue === 'signed_out'
      busy.value = 'close'
      const closed = await $fetch(path.value, {method:'POST',body:{action:'close'},retry:0}) as BrowserSession
      if (closed.status !== 'CLOSED') throw new Error()
      owned = false
      if (!mounted || !showing.value) return
      dismiss()
      if (ready || signedOut) emit('ready')
    }
  } catch {
    problem.value = action === 'close' ? 'Couldn’t close the forum. Try again.' : 'Couldn’t reach the browser. Check Source settings.'
  } finally {
    busy.value = ''
    finishPending = false
  }
}
useVisiblePolling(() => {
  if (showing.value && session.value?.canClose && !problem.value) return manage('status')
}, 1500)
</script>

<template>
  <div class="session-actions">
    <button v-if="source" type="button" class="btn" :class="unavailable ? 'btn-quiet' : 'btn-primary'" :disabled="!!busy" @click="manage('open')">
      <ActionIcon name="browser" />{{ unavailable ? 'Check browser' : 'Verify here' }}
    </button>
    <NuxtLink v-if="!unavailable || !source" class="btn" :class="source || unavailable ? 'btn-quiet' : 'btn-primary'" :to="settings">
      <ActionIcon name="settings" /> Source settings
    </NuxtLink>
    <BrowserVerificationDialog v-if="source && showing" ref="dialog" :source="source" :session="session" :busy="busy" :problem="problem"
      @close="dismiss" @open="manage('open')" @pc="manage('pc')" @check="manage('status')" @finish="manage('close')" />
  </div>
</template>

<style scoped>
.session-actions { display:flex; gap:.5rem; flex-wrap:wrap; justify-content:center; }
.session-actions .btn { font-size:.84rem; min-height:44px; padding:.6rem .8rem; }
.session-actions svg { width:17px; height:17px; }
</style>
