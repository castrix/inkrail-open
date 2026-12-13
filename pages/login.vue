<script setup lang="ts">
definePageMeta({ layout: 'default' })
const route = useRoute()
const password = ref('')
const showPassword = ref(false)
const error = ref('')
const loading = ref(false)

async function unlock() {
  error.value = ''
  loading.value = true
  try {
    await $fetch('/api/auth/login', { method: 'POST', body: { password: password.value } })
    const requested = typeof route.query.returnTo === 'string' ? route.query.returnTo : ''
    const returnTo = requested.startsWith('/') && !requested.startsWith('//') ? requested : '/library'
    await navigateTo(returnTo)
  } catch (cause: any) {
    error.value = cause?.data?.statusMessage || 'That password did not work.'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="unlock-page relative grid min-h-screen place-items-center px-5">
    <form class="surface relative w-full max-w-md rounded-3xl p-6 sm:p-8" @submit.prevent="unlock">
      <div class="mb-9 flex items-center gap-4">
        <img src="/icon.svg?v=ink2" alt="" width="46" height="46" />
        <div>
          <h1 class="font-serif text-2xl font-semibold">Unlock Inkrail</h1>
          <p class="mt-1 text-sm text-muted">Your personal novel and manga library.</p>
        </div>
      </div>
      <label for="owner-password" class="mb-2 block text-xs font-semibold uppercase tracking-[.16em] text-muted">Owner password</label>
      <input id="owner-password" v-model="password" class="field" :type="showPassword ? 'text' : 'password'" autocomplete="current-password" autofocus placeholder="Enter password" />
      <button type="button" class="btn btn-quiet mt-3" :aria-pressed="showPassword" @click="showPassword = !showPassword">{{ showPassword ? 'Hide password' : 'Show password' }}</button>
      <p role="alert" v-if="error" class="mt-3 text-sm text-[#efa58b]">{{ error }}</p>
      <button class="btn btn-primary mt-6 w-full" :disabled="loading">{{ loading ? 'Unlocking…' : 'Enter library' }}</button>
      <p class="mt-6 text-center text-xs leading-5 text-muted">Forgot the owner password? On the host computer, open the Inkrail tray menu → Settings to update the password, then restart. You can also update OWNER_PASSWORD in your private .env file.</p>
      <NuxtLink class="mt-3 flex min-h-11 items-center justify-center gap-2 text-sm text-gold" to="/docs"><ActionIcon name="book" /> Help &amp; docs</NuxtLink>
    </form>
  </div>
</template>
