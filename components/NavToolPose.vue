<script lang="ts">
export type ToolPose = 'bookmark' | 'folder' | 'extension' | 'calendar' | 'grid' | 'guide' | 'speed' | 'filter' | 'settings' | 'lock' | 'repositories' | 'novels' | 'manga'
</script>
<script setup lang="ts">
defineProps<{ name: ToolPose }>()
</script>

<template>
  <!-- The bookmark in the top bar stays a plain utility icon. -->
  <g v-if="name === 'bookmark'">
    <path d="M14 103q9-34 45-36 35-2 50 36Z" fill="#4077a0" stroke="#39213c" stroke-width="4.7"/>
    <path d="m40 73 17 30 16-6 6-21" fill="#91dfd6"/>
    <g transform="translate(18 1) scale(.92) rotate(6 59 56)">
      <NavFace view="front">
        <use href="#ir-nav-specs"/>
        <use href="#ir-nav-bow" transform="translate(18 23) rotate(-26) scale(.86)"/>
      </NavFace>
    </g>
    <g transform="rotate(9 123 67)">
      <g class="nav-prop nav-journal">
        <path d="M93 41q0-12 11-12h46v71H99q-7 0-7-8Z" fill="#23456b" stroke="#37213a" stroke-width="4.5"/>
        <path d="M148 24h-45q-12 1-10 13t11 9h48v-6" fill="#ffedb1" stroke="#40213e" stroke-width="4"/>
        <path d="M99 35h46" stroke="#d38953" stroke-width="2.8"/>
        <path d="M151 25h-49q-9 0-9 11" fill="none" stroke="#2fc3aa" stroke-width="5.5"/>
        <rect x="94" y="42" width="60" height="60" rx="5" fill="url(#ir-nav-jade)" stroke="#34203e" stroke-width="4.3"/>
        <path d="M103 44v56m45-51v42q-5 0-6 5h-32" stroke="#286386" stroke-width="3.6" fill="none"/>
        <path d="M110 49h34m-3 40 6-6" stroke="#fffaba" stroke-width="3"/>
        <g class="nav-ribbon">
          <path d="M112 32h23v50l-12-9-11 9Z" fill="#e8496f" stroke="#66233d" stroke-width="3.4"/>
          <path d="M115 36h16v14h-16" fill="#ff8f88"/>
          <use href="#ir-nav-glint" transform="translate(124 57) scale(.84)" color="#fff6b5"/>
        </g>
      </g>
    </g>
    <path d="m29 84 32 7 21-13 8 15-28 14-32-5" fill="url(#ir-nav-jade)" stroke="#3b243d" stroke-width="4"/>
    <path d="m67 88 8 12m-37-9 17 4" stroke="#fff7d4" stroke-width="3.8"/>
    <use href="#ir-nav-grip" transform="translate(88 82) rotate(-23)"/>
    <use href="#ir-nav-glint" transform="translate(148 15) scale(.74)" color="#90ffe5"/>
  </g>

  <!-- Carry a paper folder. The flap and sheets open around different hinges. -->
  <g v-else-if="name === 'folder'">
    <path d="m48 80-7 26h18l-4-7 5-12 14 19h15L78 84Z" fill="#444682" stroke="#34203b" stroke-width="4.6"/>
    <path d="m42 94-3 12h18l-4-8m17 1 4 8h17l-5-7" fill="#844853" stroke="#45243b" stroke-width="3.4"/>
    <path d="m42 98 9 1m23 0h7" stroke="#ffcf88" stroke-width="3"/>
    <path d="M31 82q10-24 26-30l17 2 9 32-22 6Z" fill="#395ba2" stroke="#35213b" stroke-width="4"/>
    <path d="M36 67q16 15 43 4l-3 8-30 7Z" fill="#ffb254" stroke="#8e3848" stroke-width="3"/>
    <path d="m30 78 16-9 15 16-24 4Z" fill="#ad593f" stroke="#482239" stroke-width="3"/>
    <g transform="translate(15 14) rotate(-10 50 40) scale(.78)">
      <NavFace view="front" eyes="happy">
        <path d="M7 26Q-1 1 13-5 60-28 99-4q12 5 3 22L17 30Z" fill="#3f5898" stroke="#321e40" stroke-width="4.8"/>
        <path d="M8 11Q10-4 52-10q36-3 49 13-46-9-93 8" fill="#79cafa"/>
        <path d="M22 18Q51 2 100 8l1 14-74 7Z" fill="#202642"/>
        <path d="M29 26Q65 9 104 18q19 4 7 12-37-6-80 3Z" fill="#6081cd" stroke="#39233c" stroke-width="4"/>
        <path d="M46 25q28-9 60-3" fill="none" stroke="#ffdd84" stroke-width="3.3"/>
        <path d="m48 4 28-2 1 16-27 2Z" fill="#fff1a7" stroke="#7f4451" stroke-width="2.8"/>
        <path d="m50 5 13 7 12-9" fill="none" stroke="#bf6244" stroke-width="2.5"/>
      </NavFace>
    </g>
    <g transform="translate(15 4) scale(.91) rotate(8 113 68)">
      <g class="nav-prop nav-folder">
        <path d="M76 91V35q0-5 6-5h22l9 10h31q6 0 6 6v46Z" fill="#f18a50" stroke="#392038" stroke-width="4.6"/>
        <g class="nav-papers">
          <path d="m93 55 37-32 18 21-10 15Z" fill="#84dccf" stroke="#402038" stroke-width="3.8"/>
          <path d="m104 50 22-26 11-4 9 18-8 9Z" fill="#ff8181" stroke="#612c48" stroke-width="3"/>
          <rect x="82" y="41" width="60" height="40" rx="4" fill="#fff4d2" stroke="#734050" stroke-width="3.5" transform="rotate(-9 110 57)"/>
          <path d="M98 47l32-5" stroke="#8e9fbb" stroke-width="3.2"/>
        </g>
        <g class="nav-lid">
          <path d="M78 96q-5 0-3-6l11-32q1-5 7-5h63q5 0 3 6l-11 32q-1 5-7 5Z" fill="url(#ir-nav-gold)" stroke="#3b243d" stroke-width="4.7"/>
          <path d="m85 77 6-18h56" stroke="#fff1a7" stroke-width="4.4"/>
          <path d="M81 91h57q6 0 7-4l9-26" fill="none" stroke="#d57243" stroke-width="4.8"/>
          <path d="M119 63l-7 20m-8-10 8 10 13-10" stroke="#943c3f" stroke-width="6.3"/>
          <path d="m136 82 6-20" stroke="#fff8bd" stroke-width="3.8"/>
        </g>
      </g>
      <use href="#ir-nav-grip" transform="translate(77 76) rotate(22)" />
    </g>
  </g>

  <!-- Fitting the last puzzle piece with an outstretched sleeve. -->
  <g v-else-if="name === 'extension'">
    <path d="M87 81q15-19 45-8l19-5-6 14 13 16-44 8-27-6Z" fill="#5e4da2" stroke="#362038" stroke-width="4.4"/>
    <path d="m119 77 25 11 5 10-35 5Z" fill="#a579da"/>
    <path d="m101 74 37-4-6 12-27 12Z" fill="#ffcf72" stroke="#63304d" stroke-width="3.2"/>
    <g transform="translate(157 16) scale(-.8 .8) rotate(-7 70 58)">
      <NavFace view="profile" eyes="happy">
        <path d="M14 29Q26 5 13-14l29 6q24-16 53 22L78 27Z" fill="#7555b5" stroke="#3e2341" stroke-width="5"/>
        <path d="M20-9Q36 0 55-6 69-6 82 9L55 3Q33 8 20-9" fill="#c4aaf9"/>
        <path d="M26 15Q46 2 76 7l14 11-63 12Z" fill="#fa718c" stroke="#552c54" stroke-width="3.5"/>
        <path d="M7 28Q52 7 107 16q15 0 12 11-57-8-97 12l-16-3Z" fill="#8663ce" stroke="#3a2044" stroke-width="4.5"/>
        <path d="M41 22q43-9 69-2" stroke="#ffd782" stroke-width="3.3" fill="none"/>
        <path d="M61-3q-14 12 5 16Q46 23 46 7q2-10 15-10" fill="#fff1a5"/>
      </NavFace>
    </g>
    <g transform="translate(1 15) scale(.85)">
      <g class="nav-prop nav-puzzle">
        <path d="M10 31h21a13 13 0 1 1 22 0h19v20a13 13 0 1 1 0 21v23H52a13 13 0 1 0-21 0H10V74a13 13 0 1 0 0-22Z" fill="url(#ir-nav-iris)" stroke="#382038" stroke-width="5"/>
        <path d="M15 90V80q8 1 12-6l13 3q12-6 18 11l10-1V69q9 4 20-3l-2 7-11 2v16H55Q43 70 28 91Z" fill="#69409c"/>
        <path d="m14 36 25-1q-14-15 1-21t10 17L28 57l-13-9Z" fill="#dbd1ff"/>
        <path d="M17 47v-8h15m4-19q0-7 8-7" stroke="#f2e5ff" stroke-width="4.5"/>
        <path d="M46 38q2 15 16 18-14 3-16 18-3-14-17-18 14-3 17-18Z" fill="#ffe986" stroke="#895599" stroke-width="2.5"/>
        <path d="m46 48 6 8-6 8-6-8Z" fill="white"/>
      </g>
    </g>
    <path d="M123 89q-11 15-29 11L76 90l9-16 26 9" fill="#b99dfa" stroke="#392038" stroke-width="4"/>
    <path d="m88 77-7 14 8 5 8-15Z" fill="#fff4c4" stroke="#64416e" stroke-width="2.6"/>
    <use href="#ir-nav-grip" transform="translate(76 82) rotate(24)"/>
    <use class="nav-magic" href="#ir-nav-glint" transform="translate(13 18) scale(.73)" color="#ffea9d"/>
    <use href="#ir-nav-glint" transform="translate(57 15) scale(.55)" color="#fb9dd3"/>
  </g>

  <g v-else-if="name === 'calendar'">
    <path d="M60 105q4-27 36-36t42 29l-2 8Z" fill="#277f8c" stroke="#38203d" stroke-width="4"/>
    <path d="m80 79 21 17 14-18 9 5-11 20-25 1Z" fill="url(#ir-nav-jade)"/>
    <g transform="translate(152 3) scale(-.91 .91) rotate(10 60 53)">
      <NavFace view="front">
        <path d="M20 40Q33-5 79 13" fill="none" stroke="#5e2f4a" stroke-width="12"/>
        <path d="M20 40Q33-5 79 13" fill="none" stroke="#69e2cf" stroke-width="7"/>
        <use href="#ir-nav-bow" transform="translate(26 17) rotate(-31) scale(.9)"/>
      </NavFace>
    </g>
    <path d="M148 67Q164 88 137 104l-37-1 7-13 25-3Z" fill="#62d7bd" stroke="#40223f" stroke-width="4"/>
    <path d="m128 87 8 15m-13-12 7 11" stroke="#f8f9cd" stroke-width="3"/>
    <g class="nav-pencil" transform-origin="135 81">
      <path d="m125 93 28-44q4-4 11 5l-28 44-15 5Z" fill="url(#ir-nav-gold)" stroke="#40203d" stroke-width="4"/>
      <path d="m148 57 10 7m-12-3 10 7" stroke="#9c4756" stroke-width="3.4"/>
      <path d="m123 101 4-8 6 5Z" fill="#fff1cb"/>
    </g>
    <use href="#ir-nav-grip" transform="translate(139 83) rotate(32) scale(.9)"/>
    <g transform="translate(0 10) scale(.89)">
      <g class="nav-prop nav-calendar">
        <path d="M14 36h61l13 62-4 7H19L4 99Z" fill="#eb8456" stroke="#392137" stroke-width="4.4"/>
        <rect x="7" y="40" width="77" height="60" rx="8" fill="#ffce89" stroke="#662643" stroke-width="3.5"/>
        <path d="M9 41h78v39l-17 15H17q-8 0-8-8Z" fill="#fff6da" stroke="#49203a" stroke-width="3"/>
        <path d="M9 55V42q0-10 10-10h57q11 0 11 10v13Z" fill="url(#ir-nav-rose)" stroke="#58263e" stroke-width="3.5"/>
        <path d="M25 22v17m42-17v17" stroke="#42233e" stroke-width="12"/>
        <path d="M25 22v17m42-17v17" stroke="#b7e7ee" stroke-width="6"/>
        <path d="M15 50h65" stroke="#d5506a" stroke-width="3"/>
        <path d="M20 64h3m-3 12h3m49-12h3" stroke="#ee9d87" stroke-width="5.5"/>
        <path d="M70 93V80h15Z" fill="#ffc58c" stroke="#d88669" stroke-width="2.6"/>
        <path class="nav-check" d="m32 73 11 11 21-22" stroke="#16856f" stroke-width="8.6"/>
      </g>
    </g>
    <use href="#ir-nav-grip" transform="translate(74 82) rotate(9)"/>
  </g>

  <!-- Hanging upside down while placing the fourth app. -->
  <g v-else-if="name === 'grid'">
    <path d="M30 4h31l15 31-46 9Z" fill="#4079bf" stroke="#362038" stroke-width="4.2"/>
    <path d="m37 6 12 11L59 6m-21 9 11 7" fill="#fbd887" stroke="#e4f6fb" stroke-width="3"/>
    <g transform="translate(95 108) scale(-.92 -.93) rotate(-12 51 51)">
      <NavFace view="front" eyes="wink">
        <path d="M26 44Q22 8 55 7" fill="none" stroke="#4abccc" stroke-width="5.3"/>
        <use href="#ir-nav-bow" transform="translate(23 16) rotate(-28) scale(.76)"/>
      </NavFace>
    </g>
    <path d="M56 5q18 3 17 21l10 9 6-16L73 5" fill="#97ddfc" stroke="#382039" stroke-width="4.3"/>
    <g class="nav-prop nav-tiles">
      <g transform="rotate(14 99 29)">
        <g class="nav-tile">
          <rect x="81" y="12" width="36" height="36" rx="9" fill="url(#ir-nav-rose)" stroke="#35223e" stroke-width="4.2"/>
          <path d="m93 20 17 10-17 10Z" fill="#fff6da" stroke="#a82f5d" stroke-width="2.7"/>
        </g>
      </g>
      <rect x="123" y="16" width="36" height="36" rx="10" fill="url(#ir-nav-jade)" stroke="#35223e" stroke-width="4.2"/>
      <path d="M129 41l7-10 6 5 5-4 6 9Z" fill="#217187"/>
      <circle cx="144" cy="26" r="4.8" fill="#fff9b9"/>
      <rect x="82" y="57" width="36" height="36" rx="10" fill="url(#ir-nav-iris)" stroke="#35223e" stroke-width="4.2"/>
      <path d="M99 80V66l9 4" fill="none" stroke="#67459b" stroke-width="6"/>
      <ellipse cx="96" cy="81" rx="6" ry="5" fill="#fff5dd" stroke="#64459a" stroke-width="2.3"/>
      <rect x="123" y="57" width="36" height="36" rx="10" fill="url(#ir-nav-gold)" stroke="#35223e" stroke-width="4.2"/>
      <path d="m141 63 4 7 8 2-6 6 1 8-7-4-8 4 2-8-6-6 8-2Z" fill="#fffcdb" stroke="#c4753c" stroke-width="2.5"/>
      <path d="M88 69q0-6 7-6m34-35q0-6 6-6m-6 46q0-5 6-5" stroke="#fffde9" stroke-width="3.8"/>
    </g>
    <use href="#ir-nav-grip" transform="translate(83 21) rotate(60) scale(.87)" />
  </g>

  <g v-else-if="name === 'guide'">
    <path d="M53 56 8 90q24 12 54-6l7-18Z" fill="#842f60" stroke="#3f203c" stroke-width="4.6"/>
    <path d="M12 89q16-3 29-17l12-7-14 22Z" fill="#ec6275"/>
    <path d="m51 80-6 24h17l1-12 5-6 6 12-1 7h21l-10-9-7-16Z" fill="#ffdeaa" stroke="#392039" stroke-width="4.6"/>
    <path d="M46 92l-5 14h23v-7l-5-5m13-1-1 13h24q1-5-9-9l-2-5" fill="#654aba" stroke="#392039" stroke-width="4"/>
    <path d="M53 54Q40 61 36 71l12 5-9 11q20 9 47 1l-7-21 18 7 4-14-31-7Z" fill="url(#ir-nav-iris)" stroke="#382039" stroke-width="4.5"/>
    <path d="m39 85 11-7 9 11 7-9 11 10m-26 9 10 2m15-2 10 1" fill="none" stroke="#ffe188" stroke-width="3"/>
    <g transform="translate(18 11) scale(.72) rotate(-13 60 55)">
      <NavFace view="profile">
        <path d="M39 16 31-7 49 2l7-15L68 1l14-9-4 23Z" fill="url(#ir-nav-gold)" stroke="#693242" stroke-width="4"/>
        <path d="m46 11 24-1" stroke="#fff7bc" stroke-width="3.3"/>
        <path d="m56-3 6 8-6 6-6-6Z" fill="#f86079" stroke="#863557" stroke-width="2.2"/>
      </NavFace>
    </g>
    <path d="M40 60q20 14 39 9l-5 10q-23 2-36-11Z" fill="#e95165" stroke="#45233a" stroke-width="3"/>
    <circle cx="57" cy="73" r="5" fill="#ffe784" stroke="#8a4254" stroke-width="2.5"/>
    <g class="nav-prop nav-handbook" transform="rotate(-9 121 58)">
      <rect x="89" y="16" width="62" height="80" rx="10" fill="#633b63" stroke="#382137" stroke-width="5"/>
      <path d="M101 78h49v12h-49q-12-6 0-12" fill="#fff6cb" stroke="#492640" stroke-width="3"/>
      <path d="M140 84h-30" stroke="#d4a279" stroke-width="2"/>
      <path d="M99 14h46q7 0 7 7v55H99Q89 77 89 85V24q0-10 10-10" fill="#59989f" stroke="#39233e" stroke-width="4"/>
      <path d="M101 18v55m7-49h36m-36 43h36" fill="none" stroke="#a3ebe1" stroke-width="3"/>
      <path d="m126 29 5 10 12 2-9 8 2 12-10-5-11 5 2-12-8-8 12-2Z" fill="url(#ir-nav-gold)" stroke="#56344a" stroke-width="3"/>
      <path d="M128 81h12v22l-6-4-6 4Z" stroke="#64243f" stroke-width="2.5" fill="#ee6678"/>
      <use class="nav-polish" href="#ir-nav-glint" transform="translate(148 17)" color="#ffffd7"/>
    </g>
    <use href="#ir-nav-grip" transform="translate(91 69) rotate(18)"/>
    <use href="#ir-nav-glint" transform="translate(12 59) scale(.74)" color="#ffdd88"/>
  </g>

  <!-- The pilot's visor and scarf follow the same tilt as her head. -->
  <g v-else-if="name === 'speed'">
    <g class="nav-streaks">
      <path d="m133 74 29-1m-58 30h35" stroke="#6bebdb" stroke-width="5.4"/>
      <path d="m139 64 14-1m-24 31 25-2" stroke="#ffd68b" stroke-width="3.4"/>
    </g>
    <path d="m70 91 22-31q34-5 64 19l-35 20-43 1Z" fill="#22658f" stroke="#382039" stroke-width="4.6"/>
    <path d="M91 68q36-24 72-12l-21 14 6 9q-34-16-52 4" fill="#f3695b" stroke="#362039" stroke-width="4.2"/>
    <path d="m100 67 38-7-20 9" fill="#ffc074"/>
    <g transform="translate(132 4) scale(-.78 .78) rotate(-12 60 50)">
      <NavFace view="profile" running>
        <path d="M19 31Q58-4 98 19l-4 16q-44-7-74 10Z" fill="#553651" stroke="#3b213b" stroke-width="4"/>
        <g transform="rotate(6 70 28)">
          <path d="M40 25Q40 9 58 8t15 15Q71 41 56 40T40 25Zm38-3Q77 6 90 8t12 16Q101 38 90 38 79 37 78 22Z" fill="url(#ir-nav-jade)" stroke="#302043" stroke-width="5"/>
          <path d="M46 25q-1-11 13-11m25 8q1-9 7-9" stroke="#fffdd5" stroke-width="4.4" fill="none"/>
          <path d="M49 34q12 5 19-8m22 7q6-1 7-9" stroke="#2a73a1" stroke-width="4" fill="none"/>
        </g>
      </NavFace>
    </g>
    <path d="M74 81q12-1 24-12l10-3q-1 16-28 22Z" fill="#ffc068" stroke="#5c2844" stroke-width="3.2"/>
    <path d="M87 76q30-8 42 9l-12 11-36 4Z" fill="url(#ir-nav-jade)" stroke="#342239" stroke-width="4"/>
    <path d="m92 79 5 17m1-18 5 15" stroke="#fff8d0" stroke-width="3"/>
    <g transform="translate(3 22) scale(.78)">
      <g class="nav-prop nav-gauge">
        <path d="M17 100a37 37 0 1 1 55 0Z" fill="#263353" stroke="#302035" stroke-width="15"/>
        <path d="M17 100a37 37 0 1 1 55 0" stroke="#78eddb" stroke-width="9.6"/>
        <path d="M45 38q18 0 29 15" stroke="#ffde77" stroke-width="9.6"/>
        <path d="M74 53q13 21-2 47" stroke="#ff776a" stroke-width="9.6"/>
        <path d="M18 72q5-27 36-24Q28 62 26 91Z" fill="#485377"/>
        <path d="m18 76 6-1m0-18 5 5m14-13v7m27 20-5-1" stroke="#fae9cf" stroke-width="4"/>
        <path class="nav-dial" d="m66 49-14 32q-6 9-13 3-8-5-1-13Z" fill="#ff754f" stroke="#471f3f" stroke-width="3.1"/>
        <circle cx="44" cy="78" r="4" fill="#fff8bc"/>
        <path d="M34 96h22" stroke="#84f0e7" stroke-width="3.7"/>
      </g>
    </g>
    <use href="#ir-nav-grip" transform="translate(74 91) rotate(-13) scale(.88)"/>
  </g>

  <g v-else-if="name === 'filter'">
    <path d="M19 105Q24 69 58 67t47 37Z" fill="#7160bd" stroke="#35203b" stroke-width="4.4"/>
    <path d="m39 69 20 20 20-12-6 21-23 3Z" fill="#fff5db"/>
    <g transform="translate(15 2) scale(.82) rotate(7 60 50)">
      <NavFace view="profile" headphones>
        <path d="M44 66q2 12 22 9" fill="none" stroke="#362447" stroke-width="4.8"/>
        <rect x="58" y="69" width="13" height="9" rx="4" fill="#59d9c4" stroke="#40233a" stroke-width="3"/>
      </NavFace>
    </g>
    <g transform="translate(15 4) scale(.91)">
      <g class="nav-prop nav-controls">
        <rect x="82" y="24" width="80" height="82" rx="13" fill="#5878a5" stroke="#38203a" stroke-width="5"/>
        <rect x="85" y="23" width="77" height="77" rx="12" fill="#313556" stroke="#37203b" stroke-width="3.4"/>
        <path d="M90 52V37q0-9 10-9h47" fill="none" stroke="#85a3cd" stroke-width="3"/>
        <path d="M98 54h52M98 81h52" stroke="#171d3b" stroke-width="10"/>
        <path d="M98 54h52M98 81h52" stroke="#95a7d8" stroke-width="4.4"/>
        <path d="M98 54h20m13 27h19" stroke="#fff0bf" stroke-width="4.8"/>
        <path d="M114 36h23" stroke="#7affd9" stroke-width="3.7"/>
        <circle cx="146" cy="36" r="2.6" fill="#ff8f91"/>
        <g class="nav-sliders">
          <g>
            <circle cx="135" cy="54" r="12.6" stroke="#38223d" stroke-width="3.6" fill="url(#ir-nav-gold)"/>
            <path d="M129 53q1-6 7-6" fill="none" stroke="#fff7de" stroke-width="3.8"/>
          </g>
          <g>
            <circle cx="111" cy="81" r="12.6" stroke="#38223d" stroke-width="3.6" fill="url(#ir-nav-jade)"/>
            <path d="M105 80q1-6 7-6" fill="none" stroke="#e3fff9" stroke-width="3.8"/>
          </g>
        </g>
      </g>
    </g>
    <path d="m32 83 32 7 22-11 10 15-29 13-36-6" fill="url(#ir-nav-iris)" stroke="#362038" stroke-width="4.6"/>
    <path d="m75 86 8 12m-13-9 6 11" stroke="#fffad9" stroke-width="3.8"/>
    <use href="#ir-nav-grip" transform="translate(93 85) rotate(-23)"/>
  </g>

  <g v-else-if="name === 'settings'">
    <path d="M50 105q8-28 34-34 39-4 55 34Z" fill="#437cab" stroke="#34203c" stroke-width="4.8"/>
    <path d="m66 80 17 10 21-5 10-6 9 25-46 1Z" fill="#ffc76c"/>
    <path d="m87 103 9-26 10 4-5 16 12-2 9-17 9 4-6 23Z" fill="#5078b7" stroke="#322643" stroke-width="3.4"/>
    <circle cx="98" cy="97" r="3.5" fill="#ffe7ab"/>
    <circle cx="117" cy="97" r="3.5" fill="#ffe7ab"/>
    <g transform="translate(149 4) scale(-.91 .91) rotate(-6 60 55)">
      <NavFace view="front" eyes="wink">
        <path d="M19 39Q31-6 83 13l8 9q-42-7-63 21Z" fill="#ed6257" stroke="#6a2646" stroke-width="3.9"/>
        <path d="m42 21 6-7m6 3 6-8m6 6 5-5" stroke="#fff1bd" stroke-width="3.5"/>
        <use href="#ir-nav-bow" transform="translate(16 23) rotate(-29) scale(.89)"/>
        <path d="m73 69 8-3m-6 7 5-2" stroke="#a35653" stroke-width="2.8"/>
      </NavFace>
    </g>
    <g class="nav-cog">
      <path d="m140 71 7-5 6 6-1 6 6 5 6 1v9l-7 3-2 5-8 4-9-4-5 1-6-6 1-8-5-4 2-9 7-1 5-6Z" fill="url(#ir-nav-gold)" stroke="#50243b" stroke-width="3.7"/>
      <circle cx="144" cy="86" r="9.2" fill="#826186" stroke="#fff2b8" stroke-width="3.3"/>
    </g>
    <g class="nav-prop nav-wrench">
      <path d="M11 17Q-5 50 28 57l36 44q8 9 18 2t3-19L44 43Q51 13 21 8l12 20-6 11-12-3Z" fill="url(#ir-nav-steel)" stroke="#392039" stroke-width="4.8"/>
      <path d="m23 12 14 16-8 14-16-2M29 54l38 44" fill="none" stroke="#fffce1" stroke-width="3.5"/>
      <path d="M39 51 73 86" stroke="#355684" stroke-width="6"/>
      <path d="M40 47 77 85" stroke="#a8ecfc" stroke-width="3"/>
      <circle cx="74" cy="93" r="6" fill="#384267" stroke="#d3f2f8" stroke-width="2.4"/>
      <use class="nav-polish" href="#ir-nav-glint" transform="translate(42 27) scale(.8)" color="#fffed4"/>
    </g>
    <use href="#ir-nav-grip" transform="translate(57 72) rotate(-34)"/>
  </g>

  <g v-else-if="name === 'repositories'">
    <path d="M65 101q5-25 29-38 40-6 44 38Z" fill="#8277c0" stroke="#392037" stroke-width="5"/>
    <g transform="translate(152 9) scale(-.87 .87) rotate(5 60 55)">
      <NavFace view="profile">
        <path d="M14 32Q8 6 42-4 76-11 95 15L38 32Z" fill="url(#ir-nav-jade)" stroke="#342039" stroke-width="4"/>
        <path d="M27 20q52-16 80-6l9 9-28 1-55 7Z" fill="#2b7590" stroke="#41233a" stroke-width="4"/>
        <path d="M33 13Q46 1 68 1m7 19 21-1" fill="none" stroke="#fff7c2" stroke-width="3.7"/>
        <circle cx="83" cy="16" r="5" fill="#ffda67" stroke="#582440" stroke-width="2"/>
      </NavFace>
    </g>
    <path d="M116 79q-8 12-23 10l-5-9-12 18 28 6Z" fill="#7ae1ca" stroke="#382039" stroke-width="4"/>
    <g transform="translate(2 13) scale(.87)">
      <g class="nav-prop nav-layers" stroke="#382036" stroke-width="4.3">
        <path d="m6 76 41-17 41 17v11l-41 20L6 87Z" fill="url(#ir-nav-jade)"/>
        <path d="m6 76 41 18 41-18" stroke="#336866" stroke-width="3"/>
        <path d="m6 57 41-17 41 17v11L47 86 6 68Z" fill="url(#ir-nav-iris)"/>
        <path d="m6 57 41 16 41-16" stroke="#7755a0" stroke-width="3"/>
        <path d="m18 68 14 6m-14 13 14 6" stroke="#fff8cf" stroke-width="3.5"/>
        <g class="nav-package">
          <path d="m6 36 41-17 41 17v12L47 66 6 48Z" fill="#df647d"/>
          <path d="m6 36 41-17 41 17-41 17Z" fill="#ffafb6"/>
          <path d="m29 27 38 18v10m-5-28L27 45v11" stroke="#ffe8ad" stroke-width="6.1"/>
          <use href="#ir-nav-bow" transform="translate(47 31) scale(.91)"/>
        </g>
      </g>
    </g>
    <use href="#ir-nav-grip" x="78" y="87" />
  </g>

  <g v-else-if="name === 'lock'">
    <g transform="translate(7 17) scale(.85) rotate(22 58 60)">
      <NavFace view="front" eyes="read">
        <path d="M19 32Q19-16 59-8q24 0 37 24l-4 20Z" fill="#655997" stroke="#36223f" stroke-width="4"/>
        <path d="M14 28Q5 0-10 4 20-17 49-9L23 33Z" fill="url(#ir-nav-iris)" stroke="#412240" stroke-width="4"/>
        <circle cx="-6" cy="6" r="9" fill="#fff6c9" stroke="#552943" stroke-width="3.6"/>
        <path d="M14 29Q52-4 95 20l2 11Q53 16 21 40Z" fill="#fff1df" stroke="#512740" stroke-width="3.7"/>
        <path d="M40 25Q60 14 88 23" stroke="#d4bef4" stroke-width="3" fill="none"/>
        <path d="M62-5Q54 10 73 7 62 21 53 8q-3-10 9-13" fill="#ffe787"/>
      </NavFace>
    </g>
    <g class="nav-dream">
      <path d="M64 15h13L66 28h13" fill="none" stroke="#39243c" stroke-width="8"/>
      <path d="M64 15h13L66 28h13" fill="none" stroke="#e1d4ff" stroke-width="4"/>
      <use href="#ir-nav-glint" color="#ffdf8c" transform="translate(89 11) scale(.65)"/>
    </g>
    <path d="M4 96q2-20 22-17l64 8 12 19H16Q3 106 4 96Z" fill="url(#ir-nav-iris)" stroke="#3a213e" stroke-width="4.5"/>
    <path d="M11 94q3-11 16-10l39 5" fill="none" stroke="#f2e6ff" stroke-width="3.6"/>
    <path d="M12 99q12 3 60-1" fill="none" stroke="#8161bd" stroke-width="3.2"/>
    <use href="#ir-nav-glint" color="#ffffcb" transform="translate(38 94) scale(.69)"/>
    <use href="#ir-nav-grip" x="76" y="96"/>
    <g class="nav-prop nav-padlock">
      <g class="nav-shackle">
        <path d="M103 58V37a21 21 0 1 1 42 0v21" stroke="#342338" stroke-width="17"/>
        <path d="M103 58V37a21 21 0 1 1 42 0v21" stroke="url(#ir-nav-steel)" stroke-width="9"/>
        <path d="M101 36q1-19 20-22" stroke="#fffad7" fill="none" stroke-width="3.6"/>
      </g>
      <rect x="89" y="49" width="69" height="55" rx="12" fill="url(#ir-nav-gold)" stroke="#392037" stroke-width="4.8"/>
      <path d="M96 91V62q0-6 6-6h40m6 1h1" stroke="#fff9bd" stroke-width="4" fill="none"/>
      <path d="M100 96h40q11 0 11-10V70" stroke="#bd633c" stroke-width="4.3" fill="none"/>
      <path d="M119 77a9 9 0 1 1 10 0l2 13h-14Z" fill="#4b2c46" stroke="#f9d573" stroke-width="2.4"/>
      <use class="nav-polish" href="#ir-nav-glint" transform="translate(149 53) scale(.84)" color="#fffbc6"/>
    </g>
  </g>

  <g v-else-if="name === 'novels'">
    <path d="M17 104q2-27 38-39 33-7 49 39Z" fill="#248880" stroke="#392034" stroke-width="4"/>
    <path d="m33 82 11 19 30-5-15-18" fill="#fff6d7" stroke="#306378" stroke-width="3.4"/>
    <g transform="translate(12 4) scale(.91) rotate(9 60 55)">
      <NavFace view="front" eyes="read">
        <use href="#ir-nav-specs"/>
        <use href="#ir-nav-feather" transform="translate(20 23) rotate(-45) scale(.79)"/>
      </NavFace>
    </g>
    <g transform="rotate(8 123 65)">
      <g class="nav-prop nav-novel">
        <rect x="84" y="22" width="70" height="80" rx="7" fill="#3eb4af" stroke="#352039" stroke-width="4.7"/>
        <path d="M93 24h50q7 0 7 7v65H93Z" fill="#ffdc92" stroke="#38203d" stroke-width="3.4"/>
        <path d="M94 22q22-5 50-3v72q-25 0-50 4Z" fill="#fff3d2" stroke="#633144" stroke-width="3.2"/>
        <path d="M103 41h31m-31 16h31m-31 13h23m-23 11h29" stroke="#b9765b" stroke-width="4.6"/>
        <path class="nav-ribbon" d="M106 20v26l7-6 8 6V20Z" fill="#f36074" stroke="#9e364d" stroke-width="2.2"/>
      </g>
    </g>
    <path d="m35 87 23 6 20-12 9 14-25 11-26-4" fill="url(#ir-nav-jade)" stroke="#38213a" stroke-width="4"/>
    <use href="#ir-nav-grip" transform="translate(86 86) rotate(10)"/>
  </g>

  <g v-else-if="name === 'manga'">
    <path d="M60 107q7-35 44-37 25 1 31 36Z" fill="url(#ir-nav-iris)" stroke="#352039" stroke-width="5"/>
    <path d="m81 84 16 13 16-12-5 19H81Z" fill="#fff8d0"/>
    <use href="#ir-nav-bow" transform="translate(95 97) scale(.63)"/>
    <g transform="translate(149 12) scale(-.85 .85) rotate(-5 60 55)">
      <NavFace view="front" eyes="wide">
        <path d="M16 26Q5 11 23 0L55-9l-2-5 7-1 3 5Q104-9 99 12q-4 10-12 9-33-4-64 10Z" fill="url(#ir-nav-rose)" stroke="#44203d" stroke-width="4"/>
        <path d="M25 9q11-9 32-11M58 11q13-2 26 3" fill="none" stroke="#ffe0b6" stroke-width="4"/>
        <path d="m40 69 6 4m30-4 6-4" stroke="#7654ad" stroke-width="3.5"/>
      </NavFace>
    </g>
    <g transform="translate(0 9) scale(.91)">
      <g class="nav-prop nav-comic">
        <rect x="10" y="21" width="68" height="82" rx="6" fill="#f8effb" stroke="#36213f" stroke-width="5"/>
        <path d="M18 29h52v22L18 64Z" fill="url(#ir-nav-iris)"/>
        <path d="m18 69 20-5v31H18Z" fill="url(#ir-nav-rose)"/>
        <path d="M44 63l26-7v39H44Z" fill="#4c77b0"/>
        <path d="M46 93 61 71l7 9-1 13Z" fill="#9efbe3"/>
        <circle cx="50" cy="70" r="4" fill="#fff1ab"/>
        <path d="m49 31-20 20 12-1-3 9 20-19H46Z" fill="#fff59d" stroke="#755087" stroke-width="2.3"/>
      </g>
    </g>
    <use href="#ir-nav-grip" x="71" y="80"/>
    <g class="nav-nib" transform-origin="129 90">
      <path d="m116 98 20-58 13 4-18 57Z" fill="#cda3ff" stroke="#3d233d" stroke-width="4"/>
      <path d="m135 41 10-20 5 24Z" fill="url(#ir-nav-gold)" stroke="#3d233d" stroke-width="4"/>
      <path d="m130 56 12 4m-9-9 10 3" stroke="#fff9cb" stroke-width="3.2"/>
      <use class="nav-polish" href="#ir-nav-glint" transform="translate(151 19) scale(.75)" color="#fff1af"/>
    </g>
    <use href="#ir-nav-grip" x="126" y="88"/>
  </g>
</template>
