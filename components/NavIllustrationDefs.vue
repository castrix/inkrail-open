<template>
  <!-- One set of inked, cel-shaded details for the whole shell, including the Tools dialog.
       Each pose moves its own instances, never these shared originals. -->
  <svg width="0" height="0" style="position:absolute;pointer-events:none" aria-hidden="true" focusable="false">
    <defs>
      <!-- Polished edges and fabric are shared by the small Tools scenes. -->
      <linearGradient id="ir-nav-gold" x1="0%" y1="0%" x2="36%" y2="100%">
        <stop stop-color="#fff9b7"/><stop offset=".38" stop-color="#ffde71"/>
        <stop offset=".72" stop-color="#ffba46"/><stop offset="1" stop-color="#ef7844"/>
      </linearGradient>
      <linearGradient id="ir-nav-steel" x1="0%" y1="20%" x2="85%" y2="80%">
        <stop stop-color="#eaffff"/><stop offset=".45" stop-color="#94c7e7"/>
        <stop offset=".48" stop-color="#d0eeff"/><stop offset=".7" stop-color="#81a9da"/>
        <stop offset="1" stop-color="#6583bd"/>
      </linearGradient>
      <linearGradient id="ir-nav-rose" x2="0%" y2="100%">
        <stop stop-color="#ffdbe1"/><stop offset=".45" stop-color="#ff92b4"/><stop offset="1" stop-color="#ec5183"/>
      </linearGradient>
      <linearGradient id="ir-nav-iris" x2="10%" y2="100%">
        <stop stop-color="#e6dfff"/><stop offset=".55" stop-color="#b394fb"/><stop offset="1" stop-color="#8051c9"/>
      </linearGradient>
      <linearGradient id="ir-nav-jade" x2="25%" y2="100%">
        <stop stop-color="#b1ffec"/><stop offset=".5" stop-color="#54d7c3"/><stop offset="1" stop-color="#2793a3"/>
      </linearGradient>

      <g id="ir-nav-bow">
        <path d="M0 0Q-12-16-22-11q-5 11 3 21l13-3-5 11 9-3 5 5L6 5q12 9 14 5 6-11 0-21Q15-15 0 0Z" fill="#db436b" stroke="#46203c" stroke-width="3.4"/>
        <path d="M-20-7Q-13-9-4 2l-14-3 2 6q-4-4-4-12ZM4 1q9-10 15-10l1 7-9 1 6 7Z" fill="#ffacb1"/>
        <circle r="5.4" fill="#ffdf7e" stroke="#8a3c4d" stroke-width="2.5"/>
      </g>
      <g id="ir-nav-specs">
        <path d="M29 54h5q2-7 22-3l1 4q4-3 7 0l2-4q18-4 21 3h5" stroke="#352142" stroke-width="3.4" fill="none"/>
        <g fill="#83dafa" fill-opacity=".15" stroke="#372344" stroke-width="3.2">
          <rect x="33" y="50" width="24" height="19" rx="8"/>
          <rect x="64" y="50" width="24" height="19" rx="8"/>
        </g>
        <path d="m36 60 6-7m25 7 6-7" stroke="#fff" stroke-width="2.6"/>
      </g>
      <g id="ir-nav-feather">
        <path d="M0 25Q-2 10 3 5L5 9q0-21 18-30l-3 16-6 6h5Q15 13 3 18Z" fill="#fff6d6" stroke="#432344" stroke-width="3"/>
        <path d="M1 25 14-6" stroke="#ce835b" stroke-width="2.5"/>
      </g>
      <g id="ir-nav-grip">
        <path d="M-12-2q-1-7 6-7l2-2q5-1 7 2 6-2 7 4 5 6-1 11-5 7-15 3l-5-4Z" fill="#eda174" stroke="#402038" stroke-width="3.6"/>
        <path d="M-10 1Q-13-7-5-7q3-4 7 0 6-1 6 3Q12 2 6 4L-4 6Z" fill="#ffedd2"/>
        <path d="m-5-7 1 6m6-6 1 5" stroke="#dc816b" stroke-width="2.4"/>
      </g>

      <g id="ir-nav-pony">
        <path d="M31 30C16 32 22 46 17 63 13 78-3 83-12 72q14 5 17-10-9 10-17 3C-2 62-10 50-7 39q-6 3-7 11C-19 31-7 17 8 15Q2 10-4 13C3 1 24-3 32 16q6 7-1 14Z" fill="#df6857" stroke="#382038" stroke-width="4"/>
        <path d="M28 18Q16 6 3 10q12-12 25 8ZM27 20Q2 16-10 39q3-15 18-20l6-1-6-2q10-3 19 4Z" fill="#ffdf99"/>
        <path d="M25 19C1 17-8 32-9 44q5-10 11-12C-8 42 1 56-7 64q9-2 12-12 1 15-8 22Q11 72 13 54q2 7-1 12c12-19-4-30 13-44Z" fill="#ffac70"/>
        <path d="M3 46q-1-12 11-18-7 9-11 18" fill="#ffe6ac"/>
        <path d="M19 29Q5 39 12 56M17 17q-1-5-8-6" stroke="#9f4250" stroke-width="2.2" fill="none"/>
        <path d="M16 14q11 1 15 12l-8 11q-2-10-12-12Z" fill="#7764af" stroke="#41203b" stroke-width="3"/>
      </g>

      <g id="ir-nav-stream">
        <path d="M33 23Q14-8-11 8q10-1 15 5-33-6-49 20 13-5 22-1-5 11-24 12 20 16 42-1-3 8-10 10Q1 55 14 39q6-7 16-7Z" fill="#dc655b" stroke="#372039" stroke-width="4.6"/>
        <path d="M24 22Q7 5-3 8q12-9 27 14M19 23Q2 9-19 18q9-2 14 2-15-5-31 8 14-3 26 2-7 13-25 16 17 6 32-7l6-6q2 6-4 12c15-5 8-15 24-19Z" fill="#ffad72"/>
        <path d="M6 22q-9-1-16 4l8 1m-25-6q14-8 22-4" fill="#ffe1a0"/>
        <path d="M14 13q14 4 15 17l-11 6Q20 25 9 22Z" fill="#73d8c3" stroke="#42243b" stroke-width="3"/>
      </g>

      <!-- Front view. The eyes and mouth are mounted separately for each expression. -->
      <g id="ir-nav-face">
        <path d="M24 32C16 50 21 81 33 89l4-7q11 14 24 7 23 5 30-11l5 5q6-11 1-34Q99 18 62 16Z" fill="#ad4951" stroke="#392036" stroke-width="4.5"/>
        <path d="M24 48q-11-2-9 10t14 12l12-1 3-17Z" fill="#ffca9d" stroke="#492439" stroke-width="3.4"/>
        <path d="M21 57q4-1 5 6" stroke="#d66e69" stroke-width="2.6" fill="none"/>
        <path d="M29 37q-9 33 11 44 10 7 21 7 13 0 24-9 12-10 7-40L66 21Z" fill="#ffbd93" stroke="#482439" stroke-width="3.8"/>
        <path d="M36 46Q27 66 42 78q10 7 19 7 11 0 22-8 10-7 7-30L68 31Z" fill="#ffefd1"/>
        <path d="M15 49C10 21 36 7 50 8Q39 4 34 10q7-13 23-4 10-11 17-2-8-2-10 5 27 1 34 27l-5-3q8 15 1 31l-3-12q1 17-6 21l1-24Q75 42 69 29q-4 15-23 18l6-12q-5 6-15 11l-3 25q-9-10-8-25l-4 6-1-10-6 9Z" fill="#ce5751" stroke="#382039" stroke-width="4.2"/>
        <path d="M17 40q4-24 31-29l14-1q24 0 32 22l-6-5q8 10 7 25L82 35l3 7q-13-8-15-22-6 16-19 21l6-14q-9 10-21 13l-3 17-3-22-8 8 2-11Z" fill="#ffad75"/>
        <path d="M22 31Q35 7 63 12q-11 0-19 9l1-4-11 9 1-4ZM71 13q16 2 19 16l-7-6 1 4Z" fill="#ffe199"/>
        <path d="M41 32q7-5 10-12m6 13q6-6 7-15m11 4 4 6" stroke="#f5865e" stroke-width="3.4" fill="none"/>
        <path d="m47 22 6-4m5 0h2m21 4 3 3" stroke="#fff4c7" stroke-width="3.3"/>
        <ellipse cx="38" cy="70" rx="6.4" ry="3.15" fill="#ff9a82"/>
        <ellipse cx="83" cy="70" rx="6.4" ry="3.15" fill="#ff9a82"/>
      </g>

      <!-- A right-facing three-quarter view for the runner and the desk poses. -->
      <g id="ir-nav-profile">
        <path d="M19 49q3 21 14 25l-5 5q11 7 21 4l8 6q18-5 24-20L61 36Z" fill="#ac4553" stroke="#382039" stroke-width="4.3"/>
        <path d="M41 44q-20-1-14 14 3 10 16 9 8 15 26 19 9 1 18-7l6-10q6-2 5-6l-5-7-2-23L62 20Z" fill="#ffbe91" stroke="#47243b" stroke-width="4"/>
        <path d="M52 39Q41 71 63 81q9 5 19-1l9-13 5-3-5-7-2-18-20-9Z" fill="#ffefd2"/>
        <path d="M35 56q3-3 5 4" fill="none" stroke="#d37068" stroke-width="3"/>
        <path d="M14 41Q15 14 41 9q-8-4-12 0Q38-3 54 6q21-6 31 9 10 6 14 24l-6-3 5 12q-14-6-17-18 0 10 6 14-14-2-20-16-3 14-15 19l-3 20-9-18q-11-5-12 6l3 15Q17 57 20 42l-6 8Z" fill="#d26050" stroke="#392037" stroke-width="4"/>
        <path d="M17 37C22 18 33 8 56 9q25-1 38 22l-7-4 6 14q-12-10-12-20l-4 13q-9-8-9-15-7 17-21 22l6-11-13 10-9-1-5 11-1-19Z" fill="#ffac74"/>
        <path d="M24 28q11-19 43-16L55 16q-13 1-21 11l2-6ZM69 14q13 2 18 11l-11-6 1 5Z" fill="#ffe39c"/>
        <path d="M38 35q14-7 17-17M57 34l7-15M25 49l2 9" stroke="#ed805b" stroke-width="3.5" fill="none"/>
        <path d="m40 23 7-5m5 1 1-1" stroke="#fff3bf" stroke-width="3.4"/>
        <ellipse cx="57" cy="69.6" rx="7" ry="3.6" fill="#ff9981"/>
      </g>

      <!-- The gold star clip ties the different poses together. -->
      <g id="ir-nav-clip">
        <path d="m0-11 4 6.7L12-3 6.1 3l1.4 8L0 7l-7 4 1-8-6-6 8-1.3Z" fill="#ffce54" stroke="#6d3549" stroke-width="2.6"/>
        <path d="m0-9 .3 10-8-3 5-1Z" fill="#fff3ac"/>
        <circle r="2.2" fill="#fffce6"/>
      </g>

      <g id="ir-nav-eye">
        <path d="M-8-6q7-5 14 0L8 5Q5 12-4 10q-6-2-4-16" fill="#fff"/>
        <ellipse rx="6.8" ry="9.4" fill="#34213b"/>
        <path d="M-5 2q4 4 10 .1Q4 8 0 8t-5-6Z" fill="#3aa9b3"/>
        <path d="M-3 6q3-1 6 0-2 3-6 0" fill="#a4f4d5"/>
        <path d="M-11-7l-3-3 6 1q10-6 17 4L8-1Q4-8-6-5l-4 5-3-5Z" fill="#362038"/>
        <circle cx="-2.5" cy="-3.2" r="3" fill="white"/>
        <circle cx="3.3" cy="3.4" r="1.15" fill="white"/>
      </g>
      <g id="ir-nav-lash">
        <path d="M-12-5Q-4 2 9-3 5 5-7 2l-5 2 2-4Z" fill="#422038"/>
      </g>
      <g id="ir-nav-smile">
        <path d="M-10 3q8-13 17-1" fill="none" stroke="#3b2038" stroke-width="4.7"/>
      </g>

      <g id="ir-nav-cans">
        <path d="M38 48Q31 6 66 8" stroke="#38213d" stroke-width="13" fill="none"/>
        <path d="M38 48Q31 6 66 8" stroke="#ab9bea" stroke-width="7" fill="none"/>
        <rect x="18" y="40" width="33" height="36" rx="14" fill="#7860bd" stroke="#35203d" stroke-width="4" />
        <rect x="23" y="42" width="23" height="29" rx="11" fill="#c2b7ff"/>
        <path d="M27 54q2-8 8-8" stroke="#f5ecff" stroke-width="3" fill="none"/>
        <path d="M30 60v-3m5 6V52m5 8v-4" stroke="#60469d" stroke-width="3.3"/>
      </g>

      <g id="ir-nav-paw">
        <path d="M-10-3C-10-12 7-11 9-5q3 5 0 8l-3 4q-9 5-14-1Z" fill="#ffdda8" stroke="#412039" stroke-width="3.7"/>
        <path d="M-7 1q-4-9 8-8 6 0 6 5Z" fill="#fff1d3"/>
        <path d="M-3 4v3m5-3v3" stroke="#df886a" stroke-width="2.2"/>
      </g>
      <path id="ir-nav-glint" d="M0-12Q1-2 10 0 1 2 0 12-1 2-10 0-1-2 0-12" fill="currentColor"/>
    </defs>
  </svg>
</template>
