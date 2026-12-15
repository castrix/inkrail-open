<script setup lang="ts">
import type { ReadTarget } from '~/shared/utils/read-comparison'

const props = defineProps<{
  targets: ReadTarget[]
  results: Record<ReadTarget, { trace: { seconds: number, speed: number }[] }>
  current: ReadTarget | null
}>()

// Use a shared scale for elapsed read time and throughput, even though
// requests are sequential. Never stretch the slower line to the faster one.
const chart = computed(() => {
  const traces = props.targets.map(target => ({ target, points: props.results[target].trace }))
  const all = traces.flatMap(s => s.points)
  const max = Math.max(.001, ...all.map(p => p.speed)) * 1.08
  const span = Math.max(1, ...all.map(p => p.seconds))
  const lines = traces.filter(s => s.points.length).map(({ target, points }) => {
    const path = points.map(p => [p.seconds / span * 320, 79 - p.speed / max * 76])
    const [x, y] = path.at(-1)!
    return { target, x, y, trace: 'M0 79L' + path.map(p => p.join(' ')).join(' ') }
  })
  return { span, lines }
})
</script>

<template>
  <div class="graph">
    <svg viewBox="0 0 320 82" preserveAspectRatio="none" role="img" :aria-label="targets.length > 1 ? 'CDN and Inkrail read speeds by elapsed time' : 'Read speed over time'">
      <defs>
        <linearGradient v-for="target in targets" :id="'speed-' + target" :key="target" :class="target" x1="0" x2="0" y1="0" y2="1">
          <stop stop-color="currentColor" stop-opacity=".25" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".01" />
        </linearGradient>
      </defs>
      <path d="M0 3H320M0 28H320M0 53H320" stroke="currentColor" stroke-dasharray="3 5" opacity=".22" />
      <path d="M0 79H320" stroke="currentColor" opacity=".22" />
      <g v-for="line in chart.lines" :key="line.target" :class="line.target">
        <path :d="line.trace + 'V79Z'" :fill="'url(#speed-' + line.target + ')'" />
        <path :d="line.trace" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
        <circle v-if="line.target === current" :cx="line.x" :cy="line.y" r="7" fill="currentColor" opacity=".18" />
        <circle :cx="line.x" :cy="line.y" r="3" fill="currentColor" />
      </g>
    </svg>
    <div class="axis" aria-hidden="true">
      <span>0s</span>
      <span v-if="chart.lines.length">{{ chart.span.toFixed(1) }}s</span>
    </div>
  </div>
</template>

<style scoped>
.graph { margin:0 8px; color:var(--muted); }
.graph svg { display:block; width:100%; height:clamp(68px,11svh,106px); overflow:visible; }
.axis { display:flex; justify-content:space-between; font-size:.69rem; margin-top:3px; }
.cdn { color:var(--accent); }
.inkrail { color:var(--server); }
</style>
