// Original, deterministic vector jackets keep screenshots independent of remote catalogs.
const palettes = [
  ['#130f30','#d86b81','#ffdfa3','#42295f','#1b1a39','#101324'],
  ['#154766','#49b0b2','#faffcd','#307f8a','#1c556b','#0b283e'],
  ['#782746','#f17e57','#ffdd8f','#a74250','#602240','#321533'],
  ['#22163a','#8465a3','#ffdcca','#614181','#342760','#191635'],
  ['#164747','#66ad93','#ffedae','#49846c','#24534b','#0e2433'],
  ['#45214c','#e586a6','#fff9ce','#bd5775','#702d5b','#341c44'],
  ['#092f54','#5c80be','#fbefd6','#4260a5','#2d326c','#0c1539'],
  ['#1d2538','#cb563d','#ffbf6d','#933229','#592136','#1f1830'],
  ['#273452','#8e9eca','#ffefba','#5a6696','#3a4474','#191e46']
]

export function jacket(n, title, print = false) {
  const [sky,haze,sun,ridge,land,front] = palettes[(n+Math.floor(n/9)*4)%palettes.length]
  const repeat = (size,fn) => Array.from({length:size},(_,i)=>fn(i)).join('')
  const stars = repeat(24,i=>`<circle cx="${(i*43+21)%240}" cy="${(i*i+13*n)%126}" r="${i%4===0?1.5:.9}" fill="#fff" opacity=".7"/>`)
  const trees = repeat(14,i=>`<path transform="translate(${i*20-7} ${227+(i*31+n)%30}) scale(${.25+((i*61+n*13)%90)/95})" fill="${land}" d="M0-64 14-36 8-36 21-14 13-14 28 20H-28L-13-14H-21L-8-36H-14Z"/>`)
  const moonX=[71,168,115,162,88,135,65,158,120][n%9]
  const motifs=[
    `<path d="M-12 222H252M42 222v14m142-14v14" stroke="${front}" stroke-width="6"/><path fill="${front}" d="M-2 192h138q12 0 21 10l19 18H0Z"/>${repeat(9,i=>`<rect x="${i*15+2}" y="199" width="10" height="11" rx="2" fill="${sun}"/>`)}<path d="M67 189V93M45 115h44M-4 102Q38 117 67 115T245 80" stroke="${front}" stroke-width="3" fill="none"/>`,
    `<path d="M66 240 85 125h24l18 115Z" fill="#fff0cd"/><path d="M79 159h35l4 28H75Zm-8 50h50l5 25H66ZM73 134h47v-7H73Z" fill="#e36342"/><path d="M76 108 96 88l20 20Zm4 1h33v19H80Z" fill="${front}"/><path d="M87 110h20v17H87Z" fill="${sun}"/><path d="M106 112l142-44v77l-142-20Z" fill="#ffd" opacity=".4"/>`,
    `<path fill="#fff9d5" d="m43 147 155-57-66 87-20-24-18 25-4-33Z"/><path fill="#ec876d" d="m88 146 110-56-91 59-13 29Z"/><path d="M51 170Q9 184 20 217q11 26 65 21" stroke="#fff3cd" stroke-width="2" stroke-dasharray="6 8" fill="none"/>`,
    `<path fill="${front}" d="M129 259v-60h-13v-14h19v-27h14v-33l9-28 10 28v37h11v43h10v54Z"/><path d="M156 127h5v25h-5Zm-13 45h17v16h-17Z" fill="${sun}"/><path d="M141 124h34l-17-40Z" fill="${front}"/>`,
    `<path fill="${front}" d="M47 248q47-73 34-147l17 51 54-55-38 79-5 68ZM0 29q78-14 99 26 60-8 65 39 8 62-86 57Q31 177 0 149Z"/>${repeat(32,i=>`<circle cx="${i*43%156}" cy="${52+(i*53)%100}" r="${i%6+1}" fill="${sun}" opacity=".52"/>`)}`,
    `<g transform="translate(91 128) rotate(13)"><path d="M0 3 22 63l15 2L56 0Z" fill="none" stroke="${front}" stroke-width="2"/><path d="M-8-14C-14-71 69-71 65-16Q58 13 38 32H20Q-2 4-8-14" fill="#da4858"/><path d="M25 32Q-6-47 29-56q33 15 3 88Z" fill="#ffde96"/><rect x="18" y="59" width="22" height="15" rx="3" fill="${front}"/></g>`,
    `<path fill="${sun}" d="M121 109v90H52Zm9 25v65h39Z"/><path d="M43 205h140l-25 20H62Z" fill="${front}"/><path d="M126 103v109" stroke="${front}" stroke-width="3"/>`,
    `<path d="M44 139h155l16-19q-76 16-185 0Zm15 11h129v7H59ZM73 130h13l-4 121H64Zm98 0h-13l4 121h18Z" fill="${front}"/>`,
    `<g fill="${front}">${repeat(10,i=>`<rect x="${i*25}" y="${135+(i*13)%60}" width="24" height="120"/>`)}</g>${repeat(32,i=>`<rect fill="${sun}" x="${i*61%231}" y="${194+i%7*8}" width="5" height="6" opacity=".75"/>`)}`
  ]
  const [first, ...rest] = title.toUpperCase().split(' ')
  const caption = print ? '' : `<g text-anchor="middle" fill="#fff6de" font-family="Georgia,serif"><text x="120" y="36" font-size="10" letter-spacing="4">INKRAIL</text>
    <text x="120" y="285" font-size="29" font-weight="bold" letter-spacing="1">${first}</text>
    <text x="120" y="312" font-size="${rest.join(' ').length>12?15:21}" letter-spacing="2">${rest.join(' ')}</text>
    <text x="120" y="337" font-size="10" letter-spacing="4">— 0${n+1} —</text></g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 360" width="480" height="720">
    <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset=".56" stop-color="${haze}"/><stop offset="1" stop-color="${sun}"/></linearGradient></defs>
    <rect width="240" height="360" fill="url(#sky)"/>${stars}
    <circle cx="${moonX}" cy="116" r="51" fill="${sun}" opacity=".16"/><circle cx="${moonX}" cy="116" r="43" fill="${sun}"/>
    <path fill="${ridge}" d="M0 167 38 141 70 169 96 152 159 176 240 121V350H0Z"/>
    <path fill="${land}" d="M0 167q64 43 125 33l116-31v193H0Z"/>
    ${[3,4,7].includes(n%9)?trees:''}
    ${motifs[n%9]}
    <path fill="${front}" d="M0 227q48 28 103 23t137-26v136H0Z"/>
    <rect x="9" y="9" width="222" height="342" rx="2" fill="none" stroke="${sun}" stroke-opacity=".56"/>
    ${caption}</svg>`
}
