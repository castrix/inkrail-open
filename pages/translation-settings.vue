<script setup lang="ts">
import type { DictionaryMode } from '~/shared/utils/dictionary'
import { targetLanguages } from '~/shared/utils/translation-languages'
useHead({title:'Translation settings — Inkrail'})
const mode=ref<DictionaryMode>()
const target=ref('')
const busy=ref(false)
const error=ref('')
async function sync(next?:{mode:DictionaryMode}|{targetLanguage:string}) {
  busy.value=true
  error.value=''
  try {
    const settings=next ? await $fetch('/api/settings/translation',{method:'POST',headers:{'x-inkrail-agents':'1'},body:next})
      : await $fetch('/api/settings/translation')
    mode.value=settings.mode
    target.value=settings.targetLanguage
  } catch { error.value=next ? 'Could not save. Your previous setting is still shown.' : 'Could not load translation settings.' }
  finally { busy.value=false }
}
onMounted(()=>sync())
async function choose(event:Event) {
  const select=event.currentTarget as HTMLSelectElement
  await sync({targetLanguage:select.value})
  select.value=target.value
}
</script>

<template>
  <div class="translations">
    <NuxtLink class="back" to="/settings"><ActionIcon name="back" /> Settings</NuxtLink>
    <h1>Translation settings</h1>
    <h2>Language</h2>
    <section class="language" :aria-busy="busy">
      <label for="target">Target language</label>
      <AgentShimmer v-if="!target && busy" height="46px" radius="12px"/>
      <select v-else id="target" class="field" :value="target" :disabled="busy || !mode" @change="choose">
        <option v-for="language in targetLanguages" :key="language.code" :value="language.code">{{ language.label }}</option>
      </select>
      <p>New chapter translations use this language. You can switch back to read a saved version.</p>
    </section>
    <h2>Dictionary</h2>
    <section aria-label="Dictionary mode" :aria-busy="busy">
      <div class="row">
        <NavPortrait name="guide" />
        <div>
          <h3>Consistent identities</h3>
          <p class="status" aria-live="polite">
            <AgentShimmer v-if="!mode && busy" width="105px" height="13px"/>
            <template v-else>{{ busy ? 'Saving…' : mode==='consistent' ? 'Source-based' : mode==='legacy' ? 'Legacy' : 'Unavailable' }}</template>
          </p>
        </div>
        <AgentShimmer v-if="!mode && busy" width="44px" height="26px" radius="20px"/>
        <AgentSwitch v-else label="Consistent identities" compact :model-value="mode==='consistent'" :disabled="busy || !mode" @update:model-value="sync({mode:$event?'consistent':'legacy'})" />
      </div>
      <div class="details">
        <p>Follow the names in the original text. Link a new name or title to the same character when the story confirms it.</p>
        <p>During translation, the worker checks earlier chapters for missing gender and appearance details. Character art uses the evidence available at that point in the story.</p>
        <p>Switch off for the Legacy dictionary. Changes apply to new jobs across your library. Existing translations stay as they are.</p>
      </div>
    </section>
    <p v-if="error" role="alert">{{ error }} <button type="button" @click="sync()">Reload</button></p>
    <NuxtLink class="agents" to="/ai-agents"><NavPortrait name="workspace"/> AI agent settings <ActionIcon name="next"/></NuxtLink>
  </div>
</template>

<style scoped>
.translations{max-width:680px;margin:auto;padding:6px 16px 46px;font-size:.94rem}
.back,.row,.agents{display:flex;align-items:center;gap:12px}
.back{color:var(--muted);gap:5px;margin-left:-4px;min-height:44px;width:max-content}
h1{font:710 clamp(1.64rem,7vw,2rem)/1.18 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;letter-spacing:-.045em;margin:12px 0 30px}
h2{color:var(--muted);font-size:.84rem;margin:0 0 9px 3px;font-weight:600}
.language{display:grid;padding:16px;gap:10px;margin-bottom:22px}
.language label{font-weight:650}
.language select{width:100%;height:46px;font-size:16px}
.language p{font-size:.86rem;line-height:1.5;color:var(--muted)}
section,.agents{border:1px solid #ffffff1c;background:#ffffff08;border-radius:18px}
.row,.agents{padding:16px;font-weight:650}
.row>div{flex:1;min-width:0}
.status{display:flex;align-items:center;height:22px;font-size:.8rem;color:#95e2ce}
.details{padding:16px;border-top:1px solid #ffffff14;color:var(--muted);line-height:1.55;font-size:.89rem}
.details p+p{margin-top:13px}
.agents{margin-top:18px}
.agents :last-child{margin-left:auto}
[role=alert]{color:#ffac91;margin-top:1rem}
[role=alert] button{text-decoration:underline}
</style>
