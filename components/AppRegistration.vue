<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { appProtocols, validAppPath, type AppDetails, type AppProtocol, type LocalApp } from '~/shared/utils/local-apps'
const props=defineProps<{ app:LocalApp|null, entries:LocalApp[] }>()
const emit=defineEmits<{ close:[], changed:[message:string,id:string] }>()
const editing=props.app?.kind==='saved'
const detail=shallowRef<AppDetails>()
const name=ref(props.app?.name.slice(0,60) || '')
const port=ref(props.app ? String(props.app.port) : '')
const protocol=ref<AppProtocol>(props.app?.protocol || 'http')
const path=ref(props.app?.path || '/')
const starter=ref('')
const password=ref('')
const error=ref('')
const confirming=ref(false)
const pending=ref(false)
const loading=ref(editing)
const updateFile=computed(()=>!!starter.value.trim() && starter.value.trim()!==detail.value?.starter)
const portNumber=computed(()=>/^\d{1,5}$/.test(port.value) ? Number(port.value) : 0)
const existing=computed(()=>props.entries.find(app=>app.port===portNumber.value && app.kind!=='found' && app.id!==detail.value?.id))
const match=computed(()=>props.entries.find(app=>app.kind==='found' && app.port===portNumber.value))
const title=computed(()=>confirming.value ? 'Remove app?' : editing ? 'Edit app' : 'Add app')
const valid=computed(()=>name.value.trim() && !existing.value && portNumber.value>0 && portNumber.value<=65535 &&
  (protocol.value==='tcp' || validAppPath(path.value.trim())) && (!editing || !!detail.value) && (!updateFile.value || password.value.length))
function useMatch() {
  const found=match.value
  if (!found) return
  name.value=found.name.slice(0,60)
  protocol.value=found.protocol
  path.value=found.path
}
onMounted(async()=>{
  if (!editing) return
  try {
    const item:AppDetails=await $fetch('/api/apps/'+props.app!.id)
    detail.value=item
    name.value=item.name
    port.value=String(item.port)
    protocol.value=item.protocol
    path.value=item.path
    starter.value=item.starter
  } catch { error.value='Could not load this app. Refresh Apps and reopen it.' }
  finally { loading.value=false }
})
async function save() {
  const removing=confirming.value
  if (pending.value || (!removing && !valid.value)) return
  error.value=''
  pending.value=true
  const refData=detail.value ? {id:detail.value.id,revision:detail.value.revision} : {}
  const body=removing ? {action:'remove',...refData} : {
    ...refData,action:'save',name:name.value.trim(),port:portNumber.value,protocol:protocol.value,
    path:protocol.value==='tcp' ? '/' : path.value.trim(),starter:starter.value.trim(),
    ...(updateFile.value && {password:password.value})
  }
  try {
    const result=await $fetch('/api/apps/registry',{method:'POST',body})
    emit('changed', removing ? 'Removed from Saved.' : name.value.trim()+' saved.', removing ? '' : result.id)
  } catch (e:any) {
    error.value=e?.data?.statusMessage || 'Could not save your changes.'
  } finally { pending.value=false; password.value='' }
}
</script>

<template>
  <AppDialog :title="title" class="app-editor" @close="!pending && emit('close')">
    <div v-if="loading" class="editor-skeleton" role="status" aria-label="Loading app settings">
      <div v-for="i of 5" :key="i"/>
    </div>
    <form v-else-if="!editing || detail" @submit.prevent="save">
      <template v-if="confirming">
        <p class="confirm-message">Remove <strong>{{ detail?.name }}</strong> from your saved apps? This leaves its files and any running service on the PC.</p>
        <div class="editor-actions">
          <button type="button" class="btn btn-quiet" :disabled="pending" @click="confirming=false; error=''">Keep app</button>
          <button type="submit" class="btn danger" :disabled="pending"><ActionIcon name="trash" />Remove</button>
        </div>
      </template>
      <template v-else>
        <div class="app-fields">
          <label>Name<input v-model="name" class="field" required maxlength="60" autocomplete="off" placeholder="My app"></label>
          <label>Port<input v-model.trim="port" class="field" required inputmode="numeric" pattern="[0-9]{1,5}" maxlength="5" autocomplete="off" placeholder="8080"></label>
        </div>
        <p v-if="existing" class="issue" role="alert">Port {{ existing.port }} is saved as {{ existing.name }}.</p>
        <p v-else-if="port && (!portNumber || portNumber>65535)" class="issue">Choose a port from 1 to 65535.</p>
        <button v-else-if="match && !app" type="button" class="match" @click="useMatch"><ActionIcon name="sparkle"/>Use detected details for {{ match.name }}</button>
        <fieldset>
          <legend>Connection</legend>
          <div class="protocols">
            <button v-for="value of appProtocols" :key="value" type="button" :aria-pressed="protocol===value" @click="protocol=value">{{ value==='tcp' ? 'TCP only' : value.toUpperCase() }}</button>
          </div>
        </fieldset>
        <label v-if="protocol!=='tcp'">Web path
          <input v-model="path" class="field file-field" placeholder="/" maxlength="256" autocomplete="off" autocapitalize="off" :spellcheck="false" required>
          <span v-if="!validAppPath(path.trim())" class="issue">Use a path like /web without a host, query or fragment.</span>
        </label>
        <p v-else class="explain">Inkrail can check this port and start its app. TCP services have no browser link.</p>
        <label>Startup file <small>Optional</small>
          <input v-model.trim="starter" class="field file-field" maxlength="1024" placeholder="C:\Apps\Reader\start.cmd" autocomplete="off" autocapitalize="off" :spellcheck="false">
        </label>
        <p class="explain">Use a local .exe, .cmd, .bat, .ps1 or Node script. Start runs it from its own folder. Put arguments in the script.</p>
        <label v-if="updateFile">Confirm owner password
          <input v-model="password" class="field" type="password" autocomplete="current-password" maxlength="256" required placeholder="Inkrail password">
        </label>
        <p class="footnote"><ActionIcon name="info"/>Saving an app leaves network access unchanged.</p>
        <div class="editor-actions">
          <button v-if="editing" type="button" :disabled="pending" class="btn btn-quiet remove" aria-label="Remove app" @click="confirming=true; error=''"><ActionIcon name="trash"/></button>
          <button type="submit" :disabled="!valid || pending" class="btn btn-primary">
            <ActionIcon :name="editing ? 'check' : 'plus'"/>{{ pending ? 'Saving…' : editing ? 'Save changes' : 'Save app' }}
          </button>
        </div>
      </template>
    </form>
    <p v-if="error" class="issue" role="alert">{{ error }}</p>
  </AppDialog>
</template>

<style scoped>
.app-fields { display:grid; grid-template-columns:minmax(0,1fr) 6rem; gap:10px; }
label,legend { font-size:.82rem; font-weight:600; line-height:1.45; min-width:0; }
form>label,fieldset { display:block; margin-top:13px; }
label small { margin-left:5px; font-size:.75rem; color:var(--muted); font-weight:400; }
label .field { width:100%; height:44px; margin-top:5px; font-weight:400; font-size:1rem; background:#0c0b134d; padding:8px 10px; }
.file-field { font-family:ui-monospace,'Cascadia Mono',monospace; }
.protocols { display:flex; background:var(--bg,#111119); border-radius:12px; padding:3px; margin-top:6px; }
.protocols button { flex:1; height:38px; text-align:center; font-size:.81rem; color:var(--muted); border-radius:9px; font-weight:600; }
.protocols button[aria-pressed=true] { color:var(--ink); background:var(--accent); }
.explain,.footnote,.issue,.match { display:flex; gap:6px; font-size:.78rem; margin-top:7px; color:var(--muted); line-height:1.5; text-align:left; overflow-wrap:anywhere; }
.footnote { margin-top:14px; }
.match { min-height:35px; color:var(--accent); align-items:center; }
.footnote svg,.match svg { flex-shrink:0; width:16px; height:16px; margin-top:1px; }
.issue,.remove { color:#ffafa9; }
.editor-actions { display:flex; margin-top:17px; gap:10px; }
.editor-actions button { flex:1; min-height:44px; }
.editor-actions .remove { flex:0 0 48px; font-size:1rem; padding-inline:8px; }
.confirm-message { font-size:.92rem; line-height:1.6; overflow-wrap:anywhere; }
.danger { background:#ffafa9; color:#351117; }
.editor-skeleton div { height:60px; background:var(--panel-soft); border-radius:10px; margin:20px 0; }
@media (prefers-reduced-motion:no-preference) {
  button { transition:transform .14s cubic-bezier(.23,1,.32,1),background-color .15s ease,color .15s ease; }
  button:active:not(:disabled) { transform:scale(.97); }
}
</style>
