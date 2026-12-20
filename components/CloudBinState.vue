<script setup lang="ts">
import { cloudUnavailable } from '~/shared/utils/cloud-bin'

const props = defineProps<{ status?: number; empty?: boolean; filtered?: boolean; back?: string; unavailable?: number }>()
defineEmits<{ retry: []; clear: [] }>()
const route = useRoute()
const content = computed(() => {
  if (props.filtered) return { heading: 'No matching titles', copy: 'Try another title or author.' }
  if (props.empty) return {
    heading: 'Cloud Bin is empty',
    copy: props.unavailable ? cloudUnavailable(props.unavailable)
      : 'Only files backed up to R2 before local deletion appear here. You have 3 days to read or keep them.'
  }
  if (props.status === 401) return {
    heading: 'Unlock Cloud Bin', copy: 'Enter your Inkrail owner password to view and manage R2 copies.'
  }
  if (props.status === 412) return {
    heading: 'Connect Cloudflare R2', copy: 'Set up R2 backups to keep cloud copies for 3 days after you delete a download.'
  }
  if (props.status === 410) return {
    heading: 'No R2 backup found', copy: 'This selection has no copy in R2. Check your Library to see if you can download it again.'
  }
  if (props.status === 503) return {
    heading: 'Couldn’t check R2', copy: 'Inkrail couldn’t verify which backups are available. Try again in a moment.'
  }
  if (props.status === 404 || props.status === 400) return {
    heading: 'Copy unavailable', copy: 'This link is invalid or the selected copy has left Cloud Bin.'
  }
  return { heading: 'Couldn’t open Cloud Bin', copy: 'Check your connection and try again.' }
})
</script>

<template>
  <section class="cloud-state" :role="empty || filtered ? 'status' : 'alert'">
    <ShelfIllustration scene="cloud" />
    <h2>{{ content.heading }}</h2>
    <p>{{ content.copy }}</p>
    <div>
      <button v-if="filtered" class="btn btn-primary" @click="$emit('clear')"><ActionIcon name="clear" /> Clear search</button>
      <NuxtLink v-else-if="empty" class="btn btn-primary" :to="back || '/library'"><ActionIcon name="library" /> Back to Library</NuxtLink>
      <NuxtLink v-else-if="status === 401" :to="{ path: '/login', query: { returnTo: route.fullPath } }" class="btn btn-primary"><ActionIcon name="lock" /> Unlock Inkrail</NuxtLink>
      <NuxtLink v-else-if="status === 412" to="/cloud-backup?provider=r2" class="btn btn-primary"><ActionIcon name="cloud" /> Set up R2</NuxtLink>
      <NuxtLink v-else-if="status === 410" to="/library" class="btn btn-primary"><ActionIcon name="library" /> Open Library</NuxtLink>
      <NuxtLink v-else-if="status === 404 || status === 400" class="btn btn-primary" :to="back || '/cloud-bin'"><ActionIcon name="back" /> Back to Cloud Bin</NuxtLink>
      <button v-else type="button" class="btn btn-primary" @click="$emit('retry')"><ActionIcon name="retry" /> Try again</button>
      <NuxtLink v-if="status === 410" class="btn btn-quiet" :to="back || '/cloud-bin'"><ActionIcon name="back" /> Cloud Bin</NuxtLink>
      <NuxtLink v-if="empty && !filtered" class="btn btn-quiet" to="/cloud-backup?provider=r2"><ActionIcon name="cloud" /> Manage backups</NuxtLink>
    </div>
  </section>
</template>

<style scoped>
.cloud-state { display:grid; justify-items:center; margin:clamp(28px,9vh,90px) auto 20px; padding-inline:6px; text-align:center; }
.shelf-art { width:clamp(176px,54vw,232px); height:auto; margin-bottom:18px; }
h2 { font:600 clamp(1.4rem,4vw,1.75rem)/1.2 var(--display); letter-spacing:-.025em; text-wrap:balance; }
p { max-width:24rem; margin-top:.6rem; color:var(--muted); font-size:.92rem; line-height:1.55; text-wrap:pretty; }
.cloud-state > div { display:flex; flex-wrap:wrap; justify-content:center; gap:8px; margin-top:22px; }
@media (max-width:400px) { .cloud-state > div { width:min(17rem,100%); } .btn { width:100%; } }
@media (max-height:580px) { .cloud-state { margin-top:12px; } .shelf-art { width:136px; margin-bottom:6px; } }
</style>
