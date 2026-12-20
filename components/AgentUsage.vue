<script setup lang="ts">
import { computed, ref } from 'vue'
import { issueLabels, providerNames, type AgentProvider, type AgentUsage, type UsageWindow } from '~/shared/utils/ai-agents'

const props = defineProps<{ provider: AgentProvider, stats?: AgentUsage, loading: boolean }>()
const open = ref(false)
const name = computed(() => providerNames[props.provider.id])
const meter = computed(() => props.stats?.meter)
const wait = computed(() => props.provider.holds.text || props.provider.holds.image)
const when = (at:number) => new Date(at).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
const dollars = (n:number) => n > 0 && n < .01 ? '<$0.01' : '$' + n.toFixed(2)
const duration = ({minutes:m,period}:UsageWindow) => period==='monthly' ? 'Monthly' : !m ? 'Limit' : !(m%1440) ? m/1440+'d' : !(m%60) ? m/60+'h' : m+'m'
const peak = computed(() => Math.max(1,...(props.stats?.hourly ?? [])))
const tokens = new Intl.NumberFormat('en',{ notation:'compact', maximumFractionDigits:1 })
const noAccount = computed(() => !props.provider.connected && !props.stats?.attempts)
const amount = computed(() => {
  const m = meter.value
  if (m?.kind === 'windows') return Math.max(...m.windows.map(w => w.used))
  if (m?.kind === 'key' && m.limit && m.remaining !== null) return Math.max(0,Math.round((1-m.remaining/m.limit)*100))
  return null
})
const summary = computed(() => {
  if (wait.value) return issueLabels[wait.value.issue] + ' · ' + new Date(wait.value.until).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})
  const m = meter.value
  if (m?.kind === 'windows') {
    const top = m.windows.reduce((a,b)=>b.used>a.used ? b : a)
    return duration(top) + ' ' + top.used + '% used'
  }
  if (m?.kind === 'key' && m.remaining !== null) return dollars(m.remaining) + ' left on key'
  if (m?.kind === 'key' && m.today !== null) return dollars(m.today) + ' today'
  if (noAccount.value) return 'Not connected'
  if (!props.stats) return props.loading ? 'Checking…' : 'Unavailable'
  if (props.stats.tokens != null) return tokens.format(props.stats.tokens) + ' tokens · 24h'
  return props.stats.attempts.toLocaleString() + (props.stats.attempts === 1 ? ' attempt' : ' attempts') + ' · 24h'
})
</script>

<template>
  <button type="button" class="usage" :aria-label="name + ' usage'" :aria-description="summary" :aria-busy="loading" :disabled="loading" @click="open=true">
    <span>Usage</span>
    <AgentShimmer v-if="loading" height="5px" />
    <span v-else-if="amount===null && stats?.attempts" class="activity" aria-hidden="true">
      <b v-for="(value,index) in stats.hourly" :key="index" :class="{active:value}" :style="{height:100*value/peak+'%'}" />
    </span>
    <i v-else aria-hidden="true" :class="{ empty:amount===null, warn:(amount ?? 0)>=85 }">
      <b :style="{width: Math.min(amount ?? 0,100) + '%'}" />
    </i>
    <span class="usage-value" :class="{ muted:noAccount, warn:wait || (amount ?? 0)>=85 }" :title="summary">
      <AgentShimmer v-if="loading" width="78px" /><template v-else>{{ summary }}</template>
    </span>
    <ActionIcon name="next"/>
  </button>
  <AppDialog v-if="open" class="usage-dialog" :title="name+' usage'" @close="open=false">
    <template #title><span class="title"><AgentMark :provider="provider.id" />{{ name }} usage</span></template>
    <div class="usage-detail">
      <p v-if="wait" class="warn">{{ issueLabels[wait.issue] }} · Retry {{ when(wait.until) }}</p>
      <template v-if="meter?.kind==='windows'">
        <h3>{{ provider.id==='opencode' ? 'OpenCode Go limits' : 'Account limits' }}</h3>
        <p v-if="provider.method==='agy'">Antigravity shares this quota across models in the same group.</p>
        <div v-for="(w,index) in meter.windows" :key="index" class="window">
          <div><b>{{ duration(w) }}{{ w.minutes ? ' window' : '' }}</b><strong>{{ w.used }}% used</strong></div>
          <i role="meter" :aria-label="duration(w)+' used'" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.min(w.used,100)" :class="{warn:w.used>=85}"><b :style="{width: Math.min(w.used,100)+'%'}" /></i>
          <p v-if="w.reset">Resets {{ when(w.reset) }}</p>
        </div>
      </template>
      <template v-else-if="meter?.kind==='key'">
        <h3>OpenRouter key</h3>
        <div v-if="amount!==null" class="window">
          <div><b>Key usage</b><strong>{{ amount }}% used</strong></div>
          <i role="meter" aria-label="Key used" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="amount" :class="{warn:amount>=85}"><b :style="{width:amount+'%'}"/></i>
        </div>
        <div v-if="meter.today!==null" class="line"><span>Spent today</span><b>{{ dollars(meter.today) }}</b></div>
        <div v-if="meter.remaining!==null" class="line"><span>Remaining on key</span><b>{{ dollars(meter.remaining) }}</b></div>
        <div v-if="meter.limit!==null" class="line"><span>Key limit</span><b>{{ dollars(meter.limit) }}</b></div>
        <p>These figures apply to this key. Your account may have other spending limits.</p>
      </template>
      <p v-else-if="!provider.connected">Connect {{ name }} to check available account limits.</p>
      <p v-else>{{ loading ? 'Checking usage…' : 'Account quota unavailable. Inkrail tracks worker activity separately.' }}</p>
      <template v-if="stats">
        <h3>Inkrail workers · last 24 hours</h3>
        <div v-if="stats.attempts" class="window">
          <div><b>Attempts per hour</b><span>Peak {{ peak }}</span></div>
          <div class="activity" role="img" :aria-label="'Hourly attempts, oldest first. '+stats.hourly.join(', ')">
            <b v-for="(value,index) in stats.hourly" :key="index" :class="{ active:value }" :style="{height:100*value/peak+'%'}" />
          </div>
          <div class="axis"><span>24h ago</span><span>Now</span></div>
        </div>
        <div class="totals">
          <div><b>{{ stats.attempts }}</b>Attempts</div>
          <div><b>{{ stats.attempts - stats.failed }}</b>Completed</div>
          <div><b>{{ stats.failed }}</b>Errors</div>
        </div>
        <p>{{ stats.attempts - stats.art }} text · {{ stats.art }} art<span v-if="stats.last"> · Last {{ when(stats.last) }}</span></p>
        <div v-if="stats.tokens!=null" class="line"><span>Reported tokens</span><b>{{ stats.tokens.toLocaleString() }}</b></div>
        <p v-if="stats.measured">Token totals cover {{ stats.measured }} of {{ stats.attempts }} attempts with reported usage.</p>
        <p>Each attempt counts once per provider, including fallback. Connection tests are excluded.</p>
      </template>
      <a v-if="provider.id==='gemini' && provider.method!=='agy' && provider.method!=='gemini-cli'" href="https://aistudio.google.com/rate-limit" rel="noopener noreferrer" target="_blank">View Google AI Studio limits ↗</a>
      <a v-if="provider.id==='openrouter'" href="https://openrouter.ai/activity" rel="noopener noreferrer" target="_blank">View OpenRouter activity ↗</a>
      <a v-if="provider.id==='opencode'" href="https://opencode.ai/console" rel="noopener noreferrer" target="_blank">Open OpenCode Console ↗</a>
    </div>
  </AppDialog>
</template>

<style scoped>
.usage { display:grid; grid-template-columns:3.1rem minmax(0,1fr) min(49%,9.5rem) 14px; width:100%; height:40px; gap:9px; align-items:center; color:var(--muted); text-align:left; font-size:.76rem; font-weight:550; font-variant-numeric:tabular-nums; }
.usage-value { white-space:nowrap; text-align:right; height:1.5em; line-height:1.5; color:var(--text); overflow:hidden; text-overflow:ellipsis; }
.usage-value .agent-shimmer { margin:.34em 0 0 auto; }
.usage svg { width:14px; height:14px; }
.usage:hover .usage-value, a { color:var(--accent); }
i { display:block; width:100%; height:5px; border-radius:5px; overflow:hidden; background:#ffffff17; color:#92dfc7; }
i.empty { background:#ffffff0d; }
.usage-value.muted { color:var(--muted); }
.activity, .window .activity { display:flex; gap:2px; align-items:end; height:15px; }
.activity b { flex:1; min-height:2px; background:#ffffff26; border-radius:3px; }
.activity .active { min-height:4px; background:#92dfc7; }
.window .activity { height:46px; gap:4px; }
.axis { color:var(--muted); font-size:.78rem; }
i b { display:block; height:100%; border-radius:inherit; background:currentColor; }
.warn, .usage-value.warn { color:#ffbc91; }
.title { display:flex; align-items:center; gap:10px; font:650 1.15rem/1.2 system-ui,sans-serif; letter-spacing:-.035em; }
.title .agent-mark { width:35px; height:35px; }
@media(min-width:640px) { .usage-dialog { width:440px; } }
.usage-detail { display:grid; gap:12px; font-size:.91rem; line-height:1.45; }
.usage-detail h3 { font-weight:640; }
.usage-detail h3:not(:first-child) { border-top:1px solid var(--line); padding-top:16px; margin-top:4px; }
.window { display:grid; gap:8px; }
.window > div, .line { display:flex; align-items:center; justify-content:space-between; gap:6px; }
.window i { height:8px; }
.usage-detail p, .totals { color:var(--muted); font-size:.82rem; }
.usage-detail p.warn { color:#ffbc91; }
.totals { display:grid; grid-template-columns:repeat(3,1fr); gap:4px; }
.totals b { display:block; font-size:1.29rem; font-weight:650; color:var(--text); }
a { font-weight:600; min-height:44px; display:flex; align-items:center; }
</style>
