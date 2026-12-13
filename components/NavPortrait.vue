<script setup lang="ts">
import type { ToolPose } from './NavToolPose.vue'

type Destination = 'library' | 'browse' | 'search' | 'workspace' | 'more' | ToolPose
defineProps<{ name: Destination }>()
</script>

<template>
  <svg class="nav-portrait" :data-portrait="name" aria-hidden="true" focusable="false"
    viewBox="0 0 168 112" fill="none" stroke-linejoin="round" stroke-linecap="round">
    <g v-if="name === 'library'">
      <!-- The hands follow the hardback, while just one leaf turns around its spine. -->
      <path d="M33 97Q30 73 64 71h37q35 0 36 26Z" fill="#98546b" stroke="#382037" stroke-width="4"/>
      <g transform="translate(28 -.5) scale(.94)">
        <NavFace view="front" />
      </g>
      <g class="nav-prop nav-book">
        <path d="M84 78Q62 64 34 68v34q27 0 50 8 23-8 50-8V68q-28-4-50 10Z" fill="#ef6363" stroke="#3e1e39" stroke-width="5"/>
        <path d="M84 80q21-12 47-11v28q-28 0-47 9Z" fill="#b8415b"/>
        <path d="M38 70q30-1 46 8 17-9 46-8m-90 27q25 0 40 7m8 0q17-7 40-7" stroke="#ffab6e" stroke-width="3"/>
        <path d="M84 81q-19-10-43-10v-8q20-1 43 10 23-11 43-10v8q-24 0-43 10Z" fill="#fff2c7" stroke="#633348" stroke-width="3.5"/>
        <path d="M81 82v23m6-23v23" stroke="#793849" stroke-width="3.3"/>
        <path class="nav-page" d="M84 74q15-16 39-19v34q-25 1-39 15Z" fill="#fff5d4" stroke="#d39166" stroke-width="3"/>
        <path d="M64 81l1 4 5 2-5 2-1 5-2-5-5-2 5-2Z" fill="#ffeb9b"/>
        <path d="m106 73 9-2v20l-4-3-5 5Z" fill="#ffdb73" stroke="#8d3742" stroke-width="2"/>
        <use href="#ir-nav-paw" x="37" y="87"/>
        <use href="#ir-nav-paw" x="131" y="87"/>
      </g>
    </g>

    <g v-else-if="name === 'browse'">
      <!-- A running pose. The scarf streams behind her, with the compass out ahead. -->
      <g class="nav-runner">
        <g class="nav-stride">
          <path d="m65 75-22 19-15-7-4 9 22 10 27-20Z" fill="#ffdfbb" stroke="#352038" stroke-width="4.8"/>
          <path d="M39 91 27 82q-8-6-10 3l-1 16q5 4 11-3l7 4Z" fill="#9662b8" stroke="#352038" stroke-width="4.4"/>
          <path d="m21 87-1 10" stroke="#ffe5ab" stroke-width="3"/>
        </g>
        <g class="nav-step">
          <path d="M69 76h20q6 4 3 11l-3 13H77l2-12-12 1Z" fill="#ffdfb1" stroke="#352038" stroke-width="4"/>
          <path d="m76 92 15 1v5l7 3q5 7-4 8H74Z" fill="#8759b2" stroke="#352038" stroke-width="4"/>
          <path d="M78 105h17" stroke="#ffedb5" stroke-width="3"/>
        </g>
        <path d="M54 53q15-10 29 3l3 8 24-4 3 12-32 3 2 12-26-3-12-8Z" fill="#68549c" stroke="#352038" stroke-width="5"/>
        <path d="m56 55-19 17 10 8 19-17" fill="#ae9bff" stroke="#392038" stroke-width="4"/>
        <path d="m48 73-5 6m19-2 12 4" stroke="#e5caff" stroke-width="4"/>
        <path class="nav-scarf" d="M75 59Q55 42 33 56 19 65 5 55q5 17 29 13l-6 7q18 0 28-10l21 4Z" fill="#52d7c5" stroke="#302039" stroke-width="4"/>
        <g transform="translate(41 -1) scale(.69) rotate(-7 60 50)">
          <NavFace view="profile" running />
        </g>
        <path d="M61 53q10 8 26 7l-3 9q-17 1-26-9Z" fill="#94f2dc" stroke="#292037" stroke-width="3.8"/>
      </g>
      <path d="m79 75 19-8 8 13-23 7" fill="#ad98ec" stroke="#352038" stroke-width="4"/>
      <g class="nav-prop nav-compass">
        <circle cx="131" cy="30" r="7.5" stroke="#fff1a7" stroke-width="5"/>
        <circle cx="131" cy="63" r="31" fill="#3bbfae" stroke="#292037" stroke-width="4.5"/>
        <path d="M105 61q5-25 29-24" stroke="#acffeb" stroke-width="4.6"/>
        <circle cx="131" cy="63" r="21.5" fill="#e1fff1" stroke="#285864" stroke-width="3.2"/>
        <g class="nav-needle" stroke="#29435a" stroke-width="2.8">
          <path d="m147 47-8 23-24 9 9-23Z" fill="#39789a"/>
          <path d="m147 47-8 23-15-14Z" fill="#ff675f"/>
          <circle cx="131" cy="63" r="4" fill="#fff5bf"/>
        </g>
        <use href="#ir-nav-paw" x="104" y="75" transform="rotate(-22 104 75)" />
      </g>
    </g>

    <g v-else-if="name === 'search'">
      <!-- The eye inside the glass tracks independently from the winking face. -->
      <path d="M49 105q4-30 39-30 32 0 37 31Z" fill="#629bc3" stroke="#352038" stroke-width="5"/>
      <g transform="translate(154 1) scale(-1.06 1.12) rotate(-5 61 55)">
        <NavFace view="front" eyes="wink" />
      </g>
      <g transform="translate(8 5) scale(.89)">
        <g class="nav-prop nav-lens">
          <path d="M27 86 9 104" stroke="#30233e" stroke-width="19"/>
          <path d="M27 86 9 104" stroke="#61b1e3" stroke-width="11"/>
          <path d="m18 101-7-7" stroke="#f8e483" stroke-width="4"/>
          <circle cx="49" cy="62" r="36" fill="#69bfe9" stroke="#34233e" stroke-width="4.6"/>
          <circle cx="49" cy="62" r="28" fill="#dff8ff" stroke="#39658a" stroke-width="3.3"/>
          <path d="M26 73q14 13 46-4-6 17-23 18-15-1-23-14" fill="#aedff6"/>
          <g class="nav-iris"><use href="#ir-nav-eye" transform="translate(51 62) scale(2.04 2.12)"/></g>
          <path d="M22 46q7-12 21-14m8 0h2" stroke="#eeffff" stroke-width="4.2"/>
          <use href="#ir-nav-glint" color="white" transform="translate(65 48) scale(.85)" />
          <use href="#ir-nav-paw" x="25" y="91" transform="rotate(32 25 91)" />
        </g>
      </g>
    </g>

    <g v-else-if="name === 'workspace'">
      <path d="M18 102q3-25 23-30l27-1q13 8 28 14l-12 20H25Z" fill="#8b75d4" stroke="#39223b" stroke-width="5"/>
      <path d="M31 80q5 12 29 11l-16 9Z" fill="#c0b3fb"/>
      <g transform="translate(19 -.8) scale(.94) rotate(9 55 57)">
        <NavFace view="profile" headphones />
      </g>
      <g class="nav-type">
        <path d="m39 100 7-12q5-6 14-1l16 6-6 12H47" fill="#c4b8ff" stroke="#39223b" stroke-width="4"/>
        <use href="#ir-nav-paw" x="78" y="93"/>
      </g>
      <g class="nav-prop nav-laptop">
        <path d="M89 97l13-46q1-5 8-5h45q7 0 5 7l-13 46q-2 9-11 9H60q-7 0-7-11Z" fill="#9577da" stroke="#31203f" stroke-width="4.5"/>
        <path d="M95 96l12-44h48l-11 43Z" fill="#c5acff"/>
        <path d="m99 89 9-36h41M59 101h35" stroke="#f5e5ff" stroke-width="3.6"/>
        <g class="nav-gear">
          <path d="M121 57h8l1.8 5 6 3 6-.4 2 7-5.5 4-1 5 1 5-7 4-4-4h-5l-4 4-7-4 1-5-2-5-5-4 2.8-7.5 6 .5 5-3Z" fill="#67489e"/>
          <circle cx="125" cy="74" r="6.1" fill="#efe6ff"/>
        </g>
      </g>
    </g>

    <g v-else-if="name === 'more'">
      <path d="M49 105q4-26 40-34 24 1 35 15l8-21 20 10q-5 31-33 31Z" fill="#d9487f" stroke="#371d3c" stroke-width="4.8"/>
      <path d="M68 79q14 5 24 21l17-20 10 8-16 18H78Z" fill="url(#ir-nav-rose)"/>
      <path d="m68 81 20 17 16-17 4 5-17 18-22-15" fill="#fff2c4" stroke="#9f3454" stroke-width="2.6"/>
      <path d="m89 94 6 6-6 6-6-6Z" fill="#ffdf69" stroke="#8b3653" stroke-width="2"/>
      <g transform="translate(147 2) scale(-.94 .94) rotate(-8 60 55)">
        <NavFace view="front" eyes="wink">
          <use href="#ir-nav-bow" transform="translate(24 21) rotate(-28) scale(.93)"/>
          <path d="m83 28 9 6m-11 0 9 6" stroke="#fffab9" stroke-width="3.6"/>
        </NavFace>
      </g>
      <g class="nav-wave">
        <path d="M132 79q-4-8-9-13l-6-10q-2-6 4-6l9 9-6-20q0-6 6-5l7 14-2-20q3-6 8-1l3 20 3-15q6-6 8 2l-2 16 4-7q6-3 6 5l-6 20q-3 9-14 16Z" fill="#ffca95" stroke="#401f37" stroke-width="4.3"/>
        <path d="m133 73-7-9q-9-11-6-11l12 10-5-26 11 17 1-25 6 25 9-19-1 22 9-11-7 18-11 12Z" fill="#fff0d3"/>
        <path d="M130 59q9-3 12 5m-6 7 8 1" fill="none" stroke="#e88f75" stroke-width="2.5"/>
        <path d="m129 72 23 7-5 12-24-7Z" fill="url(#ir-nav-rose)" stroke="#422039" stroke-width="3.8"/>
        <path d="m130 78 15 5" stroke="#fff3cb" stroke-width="3"/>
      </g>
      <g class="nav-prop nav-chat">
        <path d="M24 45h24q22 0 22 23v3q0 17-18 21l7 15-24-13H24Q2 94 2 70t22-25Z" fill="#d33770" stroke="#392039" stroke-width="4.3"/>
        <path d="M6 68q0-18 19-18h21q20 1 20 18T46 86H25Q6 86 6 68Z" fill="url(#ir-nav-rose)"/>
        <path d="M13 65q4-9 13-9h9m6 0h2" stroke="#fff5e5" stroke-width="3.5"/>
        <path d="M12 77q5 9 18 8h16q9-1 13-4" stroke="#ffb5b1" stroke-width="2.8"/>
        <g fill="#772451">
          <circle cx="20" cy="70" r="5"/><circle cx="36" cy="70" r="5"/><circle cx="52" cy="70" r="5"/>
        </g>
      </g>
    </g>
    <NavToolPose v-else :name="name" />
    <g class="nav-shine">
      <g class="nav-flare-a"><use class="nav-spark" href="#ir-nav-glint"/></g>
      <g class="nav-flare-b"><use class="nav-spark" href="#ir-nav-glint"/></g>
      <path class="nav-orbit" d="M7 68Q5 31 44 14M120 100q34-13 38-41" stroke="#ffefc0" stroke-width="4"/>
    </g>
  </svg>
</template>

<style>
.nav-portrait {
  --beat:280ms cubic-bezier(.23,1,.32,1);
  --gesture:nav-pop;
  --tilt:8deg;
  width:42px;
  height:28px;
  flex:none;
  pointer-events:none;
  overflow:visible;
}
.room-tool-links .nav-portrait, .settings-links .nav-portrait { width:54px; height:36px; }
.room-secondary .nav-portrait { width:45px; height:30px; }
.nav-portrait[data-portrait="library"] { --tilt:4deg; }
.nav-portrait[data-portrait="browse"] { --tilt:-11deg; }
.nav-portrait[data-portrait="search"] { --tilt:-5deg; --gesture:nav-zoom; }
.nav-portrait[data-portrait="workspace"] { --gesture:nav-boot; }
.nav-portrait[data-portrait="more"] { --tilt:-8deg; --gesture:nav-say; }
.nav-portrait:is([data-portrait="settings"],[data-portrait="guide"]) { --gesture:nav-twist; }
.nav-portrait:is([data-portrait="extension"],[data-portrait="grid"]) { --gesture:nav-fit; }
.nav-portrait:is([data-portrait="bookmark"],[data-portrait="novels"],[data-portrait="manga"]) { --tilt:6deg; --gesture:nav-leaf; }
.room-primary :is(a,button):not(.chosen) .nav-portrait { opacity:.78; }
.nav-portrait .nav-page, .nav-shine, .nav-orbit { opacity:0; }
.nav-shine { color:#ffe589; }
.nav-shine .nav-flare-a { transform:translate(12px,22px) scale(.85); }
.nav-shine .nav-flare-b { transform:translate(149px,28px); }
[data-portrait="browse"] .nav-flare-a { transform:translate(21px,70px) scale(.67); }
[data-portrait="browse"] .nav-flare-b { transform:translate(150px,13px) scale(.85); }
[data-portrait="search"] .nav-flare-b { transform:translate(148px,91px) scale(.76); }
[data-portrait="workspace"] .nav-flare-a { transform:translate(10px,77px) scale(.75); }
[data-portrait="workspace"] .nav-flare-b { transform:translate(125px,23px); }
[data-portrait="more"] .nav-flare-b { transform:translate(40px,30px) scale(.63); }
[data-portrait="more"] .nav-flare-a { transform:translate(20px,15px); }
:is(.chosen, .nav-arrival) .nav-shine { opacity:1; }
.nav-head { transform-origin:57px 75px; }
.nav-tail, .nav-stream { transform-origin:26px 24px; }
.nav-star, .nav-eye, .nav-prop, .nav-gear, .nav-check, .nav-headset, .nav-tile {
  transform-box:fill-box;
  transform-origin:center;
}
.nav-page { transform-origin:84px 78px; }
.nav-stride, .nav-step { transform-origin:68px 78px; }
.nav-scarf { transform-origin:73px 62px; }
.nav-needle { transform-origin:131px 63px; }
.nav-laptop { transform-origin:center bottom; }
.nav-wave { transform-origin:136px 82px; }
.nav-lid { transform-origin:114px 95px; }
.nav-dial { transform-origin:44px 78px; }
.nav-shackle { transform-origin:145px 56px; }
.nav-cog { transform-origin:144px 86px; }
.nav-orbit { transform-origin:84px 56px; }
@media (hover:hover) and (pointer:fine) {
  .room-primary :is(a,button):not(.chosen):hover .nav-portrait { opacity:1; }
}
@media (prefers-reduced-motion:no-preference) {
  .nav-portrait { transition:opacity .16s cubic-bezier(.23,1,.32,1),transform .16s cubic-bezier(.23,1,.32,1); }
  :is(a,button):active .nav-portrait { transform:scale(.93); transition-duration:0s; }
  :is(a,button):active .nav-head { transform:rotate(-6deg); }
  @media (hover:hover) and (pointer:fine) {
    :is(a,button):not(.chosen):not(:active):hover .nav-portrait { transform:translateY(-1px) rotate(-3deg); }
    :is(a,button):not(.chosen):not(:active):hover .nav-prop { animation:var(--gesture) var(--beat); }
  }

  /* Releasing a selected tab replays its gesture. All motion stays inside the artwork. */
  :is(.chosen:not(:active), .nav-arrival) .nav-head { animation:nav-nod var(--beat); }
  :is(.chosen:not(:active), .nav-arrival) :is(.nav-tail,.nav-stream) { animation:nav-swish var(--beat); }
  :is(.chosen:not(:active), .nav-arrival) .nav-eye { animation:nav-wink var(--beat); }
  :is(.chosen:not(:active), .nav-arrival) .nav-star { animation:nav-twinkle var(--beat); }
  :is(.chosen:not(:active), .nav-arrival) .nav-orbit { animation:nav-orbit var(--beat); }
  :is(.chosen:not(:active), .nav-arrival) .nav-spark { animation:nav-twinkle var(--beat); }
  .room-primary .chosen:not(:active) .nav-eye { animation:nav-wink var(--beat),nav-blink 4.6s 1.65s ease-in-out infinite; }
  .room-primary .chosen:not(:active) .nav-spark { animation:nav-twinkle var(--beat),nav-glint 2.8s ease-in-out infinite; }
  .room-primary .chosen:not(:active) .nav-flare-b .nav-spark { animation-delay:0s,1.1s; }
  /* Opening Tools gives each prop one short gesture. Idle motion stays on the current tab. */
  :is(.chosen:not(:active), .nav-arrival, .room-tool-links, .settings-links, a:focus-visible, button:focus-visible, .daily-branch button[aria-expanded=true]) .nav-prop {
    animation:var(--gesture) var(--beat);
  }
  :is(.chosen:not(:active), .nav-arrival) .nav-page { animation:nav-flip 280ms ease-in-out; }
  :is(.chosen:not(:active), .nav-arrival) .nav-runner { animation:nav-dash var(--beat); }
  :is(.chosen:not(:active), .nav-arrival) .nav-scarf { animation:nav-flutter var(--beat); }
  :is(.chosen:not(:active), .nav-arrival) .nav-stride { animation:nav-stride 280ms ease-in-out; }
  :is(.chosen:not(:active), .nav-arrival) .nav-step { animation:nav-step 280ms ease-in-out; }
  :is(.chosen:not(:active), .room-tool-links) :is(.nav-needle,.nav-dial) { animation:nav-north var(--beat); }
  :is(.chosen:not(:active), .nav-arrival) .nav-iris { animation:nav-scan 270ms ease-in-out; }
  :is(.chosen:not(:active), .nav-arrival) .nav-type { animation:nav-type 140ms ease-in-out 2; }
  :is(.chosen:not(:active), .nav-arrival) .nav-headset { animation:nav-pop var(--beat); }
  :is(.chosen:not(:active), .nav-arrival) .nav-gear { animation:nav-turn 280ms ease-out; }
  :is(.chosen:not(:active), .nav-arrival) .nav-wave { animation:nav-wave 280ms ease-in-out; }
  :is(.chosen:not(:active), .nav-arrival) .nav-chat circle { animation:nav-bubble 220ms var(--delay,0ms) ease-in-out; }
  .nav-chat circle:nth-child(2) { --delay:30ms; }
  .nav-chat circle:nth-child(3) { --delay:60ms; }
  /* Animate the parts once on reveal, then let the selected destination replay them. */
  :is(.room-tool-links, .chosen:not(:active)) .nav-lid { animation:nav-open var(--beat); }
  :is(.room-tool-links, .settings-links, .chosen:not(:active)) :is(.nav-papers,.nav-package,.nav-ribbon) { animation:nav-drop var(--beat); }
  :is(.room-tool-links, .chosen:not(:active)) .nav-tile { animation:nav-snap var(--beat); }
  :is(.room-tool-links, .chosen:not(:active)) .nav-pencil { animation:nav-write var(--beat); }
  :is(.chosen:not(:active), .daily-branch button[aria-expanded=true]) .nav-check { animation:nav-tick var(--beat); }
  :is(.room-tool-links, .chosen:not(:active)) :is(.nav-polish,.nav-magic) { animation:nav-gleam 280ms ease-in-out; }
  :is(.room-tool-links, .chosen:not(:active)) .nav-streaks { animation:nav-rush var(--beat); }
  :is(.room-tool-links, .chosen:not(:active)) .nav-cog { animation:nav-turn var(--beat); }
  :is(.room-tool-links, .settings-links, .chosen:not(:active)) .nav-sliders > g { animation:nav-swap var(--beat); }
  .nav-sliders > g:last-child { --shift:23px; }
  :is(.room-tool-links, button:focus-visible) .nav-shackle { animation:nav-latch var(--beat); }
  :is(.room-tool-links, button:focus-visible) .nav-dream { animation:nav-doze var(--beat); }
  :is(.room-tool-links, .chosen:not(:active)) .nav-nib { animation:nav-write var(--beat); }
}
@keyframes nav-nod {
  0% { transform:translateY(4px) rotate(var(--tilt)); }
  52% { transform:translateY(-2px) rotate(calc(var(--tilt) * -.4)); }
}
@keyframes nav-swish { 0% { transform:rotate(16deg); } 58% { transform:rotate(-9deg); } }
@keyframes nav-twinkle { 0% { opacity:.2; transform:scale(.8) rotate(-70deg); } 52% { transform:scale(1.2) rotate(12deg); } }
@keyframes nav-glint { 0%,68%,100% { opacity:1; } 83% { opacity:.32; } }
@keyframes nav-wink { 0%,16% { transform:scaleY(.22); } }
@keyframes nav-blink { 0%,64%,68%,100% { transform:scaleY(1); } 66% { transform:scaleY(.14); } }
@keyframes nav-orbit {
  from { opacity:0; transform:rotate(-17deg) scale(.84); }
  32% { opacity:1; }
  to { opacity:0; transform:rotate(8deg) scale(1.1); }
}
@keyframes nav-pop { 0% { transform:scale(.87); } 52% { transform:scale(1.04); } }
@keyframes nav-flip {
  0% { opacity:0; transform:scaleX(1); }
  17% { opacity:1; }
  48% { transform:translateY(-10px) scaleX(.18); }
  75% { opacity:1; transform:translateY(-5px) scaleX(-.84); }
  to { opacity:0; transform:scaleX(-1); }
}
@keyframes nav-dash { 0% { transform:translate(-9px,-4px); } 62% { transform:translate(4px,-5px); } }
@keyframes nav-stride { 0% { transform:rotate(-18deg); } 60% { transform:rotate(18deg); } }
@keyframes nav-step { 0% { transform:rotate(21deg); } 62% { transform:rotate(-22deg); } }
@keyframes nav-flutter { 0% { transform:rotate(-11deg); } 60% { transform:rotate(7deg); } }
@keyframes nav-north { 0% { transform:rotate(-142deg); } 62% { transform:rotate(21deg); } }
@keyframes nav-zoom { 0% { transform:translate(-6px,6px) scale(.85); } 52% { transform:translate(3px,-3px) scale(1.11); } }
@keyframes nav-scan { from { transform:translateX(-6px); } 66% { transform:translateX(5px); } }
@keyframes nav-boot { 0% { transform:skewX(-13deg) scaleY(.53); } 65% { transform:scaleY(1.08); } }
@keyframes nav-type { 50% { transform:translateY(-6px); } }
@keyframes nav-wave { 0%,74% { transform:rotate(-13deg); } 40% { transform:rotate(16deg); } }
@keyframes nav-turn { from { transform:rotate(-138deg) scale(.82); } }
@keyframes nav-say { 0% { transform:translate(8px,3px) scale(.78); } 50% { transform:scale(1.07); } }
@keyframes nav-bubble { 34% { transform:translateY(-9px); } }
@keyframes nav-twist { 0% { transform:rotate(-24deg); } 52% { transform:rotate(10deg); } }
@keyframes nav-fit { 0% { transform:translateY(-9px) rotate(15deg) scale(.85); } 54% { transform:rotate(-5deg) scale(1.03); } }
@keyframes nav-drop { from { transform:translateY(-12px); } 62% { transform:translateY(3px); } }
@keyframes nav-open { 0% { transform:scaleY(.5); } 61% { transform:scaleY(1.1); } }
@keyframes nav-snap { 0% { transform:translate(-4px,-5px) rotate(-34deg); } 66% { transform:rotate(8deg); } }
@keyframes nav-swap { 0%,100% { transform:translateX(0); } 50% { transform:translateX(var(--shift,-23px)); } }
@keyframes nav-latch { 0% { transform:translateY(-10px) rotate(15deg); } 64% { transform:translateY(4px); } }
@keyframes nav-leaf { from { transform:translateY(6px) rotate(-9deg); } 58% { transform:translateY(-4px) rotate(4deg); } }
@keyframes nav-tick { from { opacity:.3; transform:scale(.44) rotate(-19deg); } 58% { transform:scale(1.12); } }
@keyframes nav-rush { from { opacity:0; transform:translateX(-26px); } 65% { transform:translateX(3px); } }
@keyframes nav-gleam { 0%,65% { opacity:.06; } 35%,100% { opacity:1; } }
@keyframes nav-doze { from { opacity:0; transform:translate(-6px,12px); } 58% { transform:translateY(-3px); } }
@keyframes nav-write { 0% { transform:rotate(22deg); } 62% { transform:rotate(-8deg); } }
@media (forced-colors:active) {
  .nav-portrait { forced-color-adjust:none; }
  .room-rail .chosen, .room-tool-links .chosen { outline:2px solid Highlight; }
}
</style>
