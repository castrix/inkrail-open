<script setup lang="ts">
defineEmits<{ select: [] }>()
const id = useId()
const route = useRoute()
const selected = computed(() => route.path === '/schedules' || route.path.startsWith('/schedules/'))
const expanded = ref(selected.value)
watch(selected, (value: boolean) => { expanded.value = value })
</script>

<template>
  <div class="daily-branch">
    <button type="button" :class="{ chosen: selected && !expanded }" :aria-expanded="expanded" :aria-controls="id"
      @click="expanded = !expanded">
      <NavPortrait name="calendar" />Daily sync<ActionIcon name="down" class="branch-arrow" />
    </button>
    <div :id="id" v-show="expanded" class="branches" role="group" aria-label="Daily sync">
      <NuxtLink v-for="item in syncSections" :key="item.path" :to="item.path"
        :class="{ chosen: selected && (route.params.media || 'novels') === item.slug }"
        :aria-current="selected && (route.params.media || 'novels') === item.slug ? 'page' : undefined"
        @click="$emit('select')">
        <NavPortrait :name="item.slug" />{{ item.title }}
      </NuxtLink>
    </div>
  </div>
</template>

<style scoped>
.daily-branch > button { width:100%; margin:0; border:0; border-radius:12px; }
.branch-arrow { margin-left:auto; font-size:17px; color:var(--muted); }
button[aria-expanded=true] .branch-arrow { transform:rotate(180deg); }
.branches { padding-left:36px; }
.branches a { min-height:44px; position:relative; font-size:.875rem; }
.branches a::before {
  content:""; position:absolute; right:calc(100% + 3px); top:0; height:50%; width:13px;
  border-left:1.5px solid #686475; border-bottom:1.5px solid #686475; border-radius:0 0 0 8px;
}
.branches a + a::before { top:-50%; height:100%; }
.branches .nav-portrait { width:39px; height:26px; }
@media(max-width:959px) {
  .branches .nav-portrait { width:45px; height:30px; }
}
@media(prefers-reduced-motion:no-preference) {
  .branch-arrow { transition:transform 180ms ease; }
  .branches { animation:branch-in 160ms ease-out; }
  @keyframes branch-in { from { opacity:0; transform:translateY(-4px); } }
}
</style>
