<script setup lang="ts">
import { cloudCount, type CloudScope } from '~/shared/utils/cloud-bin'

const props = defineProps<{ selection: CloudScope & { count: number }; busy: boolean }>()
defineEmits<{ close: []; confirm: [] }>()
const purge = computed(() => props.selection.action === 'purge')
const heading = computed(() => {
  if (!purge.value) return props.selection.count > 1 ? 'Keep these R2 copies?' : 'Keep this R2 copy?'
  return props.selection.count > 1 ? 'Delete these R2 copies?' : 'Delete this R2 copy?'
})
const scope = computed(() => {
  const n = props.selection.count
  if (props.selection.whole) return n === 1 ? 'the remaining file for this title' : 'all ' + cloudCount(n, 'file') + ' for this title'
  if (props.selection.chapter) return cloudCount(n, 'file') + ' in this chapter'
  return 'this file'
})
</script>

<template>
  <AppDialog :title="heading" class="cloud-confirm" :aria-busy="busy" @close="!busy && $emit('close')">
    <div class="selection">
      <ShelfBinArt cloud filled />
      <strong>{{ selection.label }}</strong>
    </div>
    <p v-if="purge">Permanently delete {{ scope }} from R2 now? This skips the remaining waiting period and can’t be undone.</p>
    <p v-else>Cancel cloud deletion for {{ scope }}? Inkrail will keep {{ selection.count === 1 ? 'it' : 'them' }} in R2 and remove {{ selection.count === 1 ? 'it' : 'them' }} from Cloud Bin. Local files stay deleted.</p>
    <div class="actions">
      <button type="button" class="btn btn-quiet" :disabled="busy" @click="$emit('close')">Cancel</button>
      <button type="button" class="btn" :class="purge ? 'purge' : 'keep'" :disabled="busy" @click="$emit('confirm')">
        <ActionIcon :name="purge ? 'remove' : 'restore'" /> {{ busy ? 'Updating…' : purge ? 'Delete now' : 'Confirm keep' }}
      </button>
    </div>
  </AppDialog>
</template>

<style scoped>
.selection { display:flex; align-items:center; gap:10px; background:var(--panel-soft); padding:8px 12px; border-radius:13px; }
strong { font-size:.94rem; font-weight:580; overflow-wrap:anywhere; }
p { margin:16px 0 21px; font-size:.92rem; line-height:1.5; color:var(--muted); }
.actions { display:flex; gap:10px; }
.actions .btn { flex:1; border-radius:13px; min-height:46px; }
.actions .btn + .btn { flex:1.55; border-color:transparent; }
.purge { color:#32161c; background:#ff9e9a; }
.keep { color:#102c26; background:#9cddcc; }
</style>
