<script setup lang="ts">
const emit = defineEmits<{ connected: [] }>()
const pending = ref(false)
const failed = ref(false)
async function connect(event: Event) {
  if (pending.value) return
  const form = event.currentTarget as HTMLFormElement
  pending.value = true
  failed.value = false
  try {
    const body = Object.fromEntries(new FormData(form))
    await $fetch('/api/settings/cloud/connect', { method: 'POST', body, retry: 0 })
    form.reset()
    emit('connected')
  } catch {
    failed.value = true
    const secret = form.elements.namedItem('secret') as HTMLInputElement
    secret.value = ''
    secret.focus()
  } finally { pending.value = false }
}
</script>

<template>
  <form autocomplete="off" @submit.prevent="connect">
    <p>Use a read-only S3 key to restore, or a read and write key to back up this PC.</p>
    <label>Cloudflare account ID or S3 endpoint
      <input name="endpoint" class="field" placeholder="Account ID or https://…" required maxlength="160" autocapitalize="none" spellcheck="false" />
    </label>
    <label>Bucket name
      <input name="bucket" class="field" placeholder="my-inkrail-library" required maxlength="63" autocapitalize="none" spellcheck="false" />
    </label>
    <label>Access key ID<input type="password" name="key" autocomplete="off" class="field" required minlength="12" maxlength="128" /></label>
    <label>Secret access key<input type="password" name="secret" autocomplete="new-password" class="field" required minlength="24" maxlength="256" /></label>
    <p v-if="failed" role="alert">Couldn’t connect. Check the bucket name, S3 credentials and access, then re-enter the secret.</p>
    <p><ActionIcon name="lock" /> Keys are encrypted for this Windows account.</p>
    <button class="btn btn-primary" :disabled="pending">{{ pending ? 'Checking access…' : 'Connect and check for backups' }}</button>
  </form>
</template>

<style scoped>
form { display:grid; gap:9px; font-size:.85rem; }
p { color:var(--muted); line-height:1.5; }
p[role=alert] { color:#ffb0a3; }
p :deep(svg) { display:inline; width:15px; height:15px; vertical-align:-2px; }
label { font-weight:540; }
.field { display:block; width:100%; margin-top:4px; font-weight:400; background:var(--bg); min-height:44px; }
button { min-height:46px; border-radius:14px; }
</style>
