<script setup lang="ts">
defineProps<{
  view: 'front' | 'profile'
  eyes?: 'read' | 'wink' | 'happy' | 'wide'
  running?: boolean
  headphones?: boolean
}>()
</script>

<template>
  <!-- Local coordinates keep each character's hair tie, chin and star as stable pivots. -->
  <g class="nav-head">
    <g :class="running ? 'nav-stream' : 'nav-tail'">
      <use :href="running ? '#ir-nav-stream' : '#ir-nav-pony'" />
    </g>
    <use :href="view === 'front' ? '#ir-nav-face' : '#ir-nav-profile'" />
    <g v-if="view === 'front'">
      <g class="nav-eye">
        <use :href="eyes === 'read' ? '#ir-nav-lash' : eyes === 'happy' || eyes === 'wink' ? '#ir-nav-smile' : '#ir-nav-eye'" x="45" y="57"/>
        <g transform="translate(76 57) scale(-1 1)">
          <use :href="eyes === 'read' ? '#ir-nav-lash' : eyes === 'happy' ? '#ir-nav-smile' : '#ir-nav-eye'"/>
        </g>
      </g>
      <g v-if="eyes === 'happy' || eyes === 'wink'">
        <path d="M54 70q6 2 13 0-1 10-6.5 10T54 70" fill="#8d344a" stroke="#5d2b41" stroke-width="2"/>
        <path d="M57 76q3-4 7 0-2 5-7 0" fill="#ff8781"/>
      </g>
      <ellipse v-else-if="eyes === 'wide'" cx="61" cy="73" rx="3.4" ry="4.2" fill="#893d53"/>
      <path v-else d="M56 71q4 5 9 0" fill="none" stroke="#72354a" stroke-width="2.9" />
    </g>
    <g v-else>
      <g class="nav-eye">
        <use :href="eyes === 'happy' ? '#ir-nav-smile' : eyes === 'read' ? '#ir-nav-lash' : '#ir-nav-eye'" x="65" y="55" />
        <g v-if="eyes !== 'read' && eyes !== 'happy'" transform="translate(87 55) scale(-.5 .82)">
          <use href="#ir-nav-eye" />
        </g>
      </g>
      <path v-if="running || eyes === 'happy'" d="M72 69h12q-2 10-8 7Z" fill="#f47176" stroke="#6c2e45" stroke-width="2.3"/>
      <path v-else d="M74 70q4 4 8 0" fill="none" stroke="#67334c" stroke-width="2.9"/>
    </g>
    <g v-if="headphones" class="nav-headset"><use href="#ir-nav-cans"/></g>
    <slot />
    <g class="nav-star"><use href="#ir-nav-clip" :x="headphones ? 23 : 26" y="27" /></g>
  </g>
</template>
