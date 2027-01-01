<script setup lang="ts">
import { ref, computed, watch, onMounted, useTemplateRef } from 'vue'
import { wtrMagicToken } from '~/shared/utils/wtr-magic'
import { accountHints, type AccountStep, type BrowserSession } from '~/shared/utils/browser-sessions'

const props=defineProps<{session?:BrowserSession; busy:boolean; refreshing?:boolean}>()
const emit=defineEmits<{open:[pc:boolean]; refresh:[]}>()
const linkField=useTemplateRef<HTMLInputElement>('linkField')
const linkError=ref('')
const email=useTemplateRef<HTMLInputElement>('email')
const password=useTemplateRef<HTMLInputElement>('password')
const result=ref<AccountStep>(), pending=ref(''), confirming=ref(false), secure=ref(false)
const step=computed(()=>result.value || props.session?.accountStep)
const active=computed(()=>props.session?.canClose && !props.session.accountStep)
const signedIn=computed(()=>step.value==='signed_in')
const disabled=computed(()=>props.busy || !!pending.value)
onMounted(()=>{secure.value=window.isSecureContext})
watch(()=>props.session?.accountStep, (value:AccountStep|undefined)=>{
  if(value && value!=='loading')result.value=value
  else if(!value && result.value!=='signed_in' && result.value!=='signed_out')result.value=undefined
})
function open(pc:boolean) {
  if(disabled.value)return
  result.value=undefined
  emit('open',pc)
}
async function account(action:'magicLink'|'email'|'password'|'check'|'disconnect') {
  if(disabled.value)return
  if((action==='email' || action==='password' || action==='magicLink') && !secure.value)return
  linkError.value=''
  const link=action==='magicLink' ? linkField.value?.value.trim() : undefined
  if(action==='magicLink' && !wtrMagicToken(link)){
    linkError.value='Paste the complete WTR-LAB magic link from your email.'
    linkField.value?.focus()
    return
  }
  if(linkField.value)linkField.value.value=''
  const payload=action==='magicLink'?{action,link}:action==='email'?{action,email:email.value?.value.trim()}:
    action==='password'?{action,password:password.value?.value}:{action}
  if(password.value)password.value.value=''
  pending.value=action
  try {
    const data=await $fetch('/api/extensions/wtr-lab/account',{
      method:'POST',headers:{'x-inkrail-view':'1'},body:payload,retry:0
    }) as {step:AccountStep}
    result.value=data.step
    if(action==='magicLink' && ['signed_out','unavailable','invalid_credentials'].includes(data.step))
      linkError.value='Sign-in was not confirmed. Check the window on your PC or request a fresh link.'
    if(signedIn.value && email.value)email.value.value=''
    emit('refresh')
  } catch {result.value='unavailable'}
  finally {pending.value='';confirming.value=false}
}
</script>

<template>
  <section class="wtr-account" aria-label="WTR-LAB account" :aria-busy="!!pending">
    <header>
      <h3><ActionIcon name="lock" /> Account</h3>
      <button type="button" :disabled="disabled" @click="account('check')"><ActionIcon name="retry" />{{ pending==='check'?'Checking…':'Check sign-in' }}</button>
    </header>
    <p v-if="step" role="status" :class="{connected:signedIn}">{{ accountHints[step] }}</p>
    <p v-else>Sign in with WTR-LAB. Inkrail keeps the session on this PC and does not save your password.</p>
    <template v-if="!signedIn">
      <form v-if="secure && !active && (!step || ['signed_out','email','password','invalid_credentials'].includes(step))" method="post"
        @submit.prevent="account(step==='password'?'password':'email')">
        <label v-if="step==='password'">Password
          <input ref="password" class="field" type="password" autocomplete="current-password" maxlength="512" required :disabled="disabled" />
        </label>
        <label v-else>Email
          <input ref="email" class="field" type="email" autocomplete="username" placeholder="WTR-LAB email" maxlength="254"
            autocapitalize="none" spellcheck="false" required :disabled="disabled" />
        </label>
        <button type="submit" class="btn btn-primary" :disabled="disabled"><ActionIcon name="key" />
          {{ pending==='email' || pending==='password' ? 'Connecting…' : step==='password'?'Sign in':'Continue with email' }}
        </button>
      </form>
      <p v-else-if="!secure">Use the window on your PC to enter your email, password or code.</p>
      <form v-if="secure" method="post" class="magic" autocomplete="off" @submit.prevent="account('magicLink')">
        <label>Magic link from email
          <input ref="linkField" class="field" type="password" autocomplete="off" data-1p-ignore data-lpignore="true"
            inputmode="url" placeholder="Paste magic link" spellcheck="false" autocapitalize="none" maxlength="2048"
            :disabled="disabled" required @input="linkError=''" />
        </label>
        <button class="btn btn-primary" type="submit" :disabled="disabled"><ActionIcon name="key" />
          {{ pending==='magicLink' ? 'Signing in…' : 'Use magic link' }}
        </button>
        <p v-if="linkError" role="alert" class="link-error">{{ linkError }}</p>
      </form>
      <p v-else>To paste a magic link, open Inkrail over HTTPS or use localhost on your PC.</p>
      <div class="entry">
        <button type="button" :disabled="disabled || refreshing" @click="open(true)"><ActionIcon name="external" />Sign in on PC</button>
        <button type="button" :disabled="disabled || refreshing" @click="open(false)"><ActionIcon name="browser" />Verify here</button>
      </div>
      <p v-if="active">Signing in will replace the current chapter view. The download stays queued.</p>
    </template>
    <button v-if="signedIn || session?.accountStep" type="button" :disabled="disabled" @click="confirming=true">Disconnect this session</button>
    <AppDialog v-if="confirming" title="Disconnect WTR-LAB?" @close="confirming=false">
      <p>This closes the WTR-LAB window and clears its WebView2 sign-in on this PC. Your downloads and other accounts stay intact.</p>
      <div class="mt-4 flex justify-end gap-2">
        <button type="button" class="btn btn-quiet" :disabled="disabled" @click="confirming=false">Cancel</button>
        <button type="button" class="btn btn-danger" :disabled="disabled" @click="account('disconnect')">Disconnect</button>
      </div>
    </AppDialog>
  </section>
</template>

<style scoped>
.wtr-account {margin-top:12px;border-top:1px solid var(--line);padding:5px 0 8px;font-size:.83rem;}
header,h3,.entry,button {display:flex;align-items:center;gap:6px;}
header {justify-content:space-between;flex-wrap:wrap;}
h3 {font-weight:650;}
button {min-height:42px;font-weight:600;justify-content:center;}
button:not(.btn) {color:var(--accent);}
button:disabled {opacity:.55;}
svg {width:16px;height:16px;flex:none;}
p {font-size:.81rem;color:var(--muted);line-height:1.45;}
.connected {color:#80ebc6;}
form {display:flex;align-items:end;flex-wrap:wrap;gap:8px;margin:12px 0;}
label {display:grid;gap:5px;min-width:0;flex:1 1 175px;}
input {min-width:0;width:100%;font-size:1rem;background:var(--bg);padding-block:9px;}
form button {flex:1 1 auto;}
.magic {border-top:1px solid var(--line);padding-top:12px;}
.link-error {flex-basis:100%;color:#ffb3a2;}
.entry {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(128px,100%),1fr));gap:6px;margin-top:10px;}
.entry button {background:var(--accent-soft);border-radius:12px;padding-inline:6px;}
</style>
