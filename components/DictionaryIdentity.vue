<script setup lang="ts">
import { displaySkinKey, type ReaderEntity } from '~/shared/utils/encyclopedia'
import { dictionaryLabels, type ReaderSkin } from '~/shared/utils/dictionary'

const props=defineProps<{entry:ReaderEntity,anchor?:Record<string,string>}>()
const emit=defineEmits<{close:[],choose:[key:string,id:string]}>()
const modal=ref<HTMLDialogElement>()
const viewingArt=ref(false)
const portrait=ref<HTMLButtonElement>()
const name=computed(()=>props.entry.translatedName || props.entry.originalName)
const choices=computed(()=>(props.entry.skinChoices || []).filter(s=>s.position<=(props.entry.throughPosition ?? Infinity)))
const selection=ref('')
const preferenceKey=computed(()=>displaySkinKey(props.entry))
const chosen=computed(()=>choices.value.find((s:ReaderSkin)=>s.id===selection.value))
const skin=computed(()=>{
  const latest=props.entry.latestSkin
  return chosen.value || choices.value.at(-1) || (latest && latest.position <= (props.entry.throughPosition ?? Infinity) ? latest : undefined)
})
const picture=computed(()=>chosen.value?.avatarUrl || props.entry.avatarUrl || props.entry.fullBodyImageUrl)
const artwork=computed(()=>chosen.value ? chosen.value.fullBodyImageUrl : props.entry.fullBodyImageUrl)
watch(preferenceKey,(key:string)=>{
  selection.value=''
  if(import.meta.client) try { selection.value=localStorage.getItem(key) || '' } catch { /* session only */ }
},{immediate:true})
function choose(id=''){
  selection.value=id
  emit('choose',preferenceKey.value,id)
  try {
    if(id) localStorage.setItem(preferenceKey.value,id)
    else localStorage.removeItem(preferenceKey.value)
  } catch { /* Local storage may be disabled. */ }
}
const gender=computed(()=>{
  const g=props.entry.gender
  return g && g!=='unknown' ? g[0]!.toUpperCase()+g.slice(1) : ''
})
const aliases=computed(()=>{
  const item=props.entry
  const seen=new Set([name.value,item.originalName,item.romanization || ''].map(v=>v.trim().toLocaleLowerCase()))
  const list:{name:string,qualifier:string}[]=[]
  function add(text:string,qualifier='') {
    const key=text.trim().toLocaleLowerCase()
    if (!key || seen.has(key)) return
    seen.add(key)
    list.push({name:text,qualifier})
  }
  for(const a of item.displayAliases || []) if(a.kind==='alias') add(a.name)
  for(const link of item.nameHistory || []) {
    add(link.name,link.newBody ? link.previous?'previous life':'new identity' :
      link.kind==='alias' ? '' : link.previous?'formerly':'later name')
  }
  for(const a of item.displayAliases || []) {
    if (a.kind==='spelling') add(a.name,'spelling')
    seen.add(a.originalName.toLocaleLowerCase())
  }
  for(const alias of item.aliases || []) add(alias)
  return list
})
const paragraphs=computed(()=>{
  const e=props.entry
  const detail=e.physicalDescription?.trim()
  // Keep the complete physical description on phone screens. The short
  // wardrobe summary often omits the face and build behind the first note.
  const appearance=detail && detail.length<=540 ? detail : e.appearanceSummary || detail
  const pieces=e.type==='CHARACTER' ? [
    {text:appearance,refs:[e.initialAppearance?.position,e.appearancePosition]},
    {text:e.introduction || e.firstIntroduction?.description,refs:[e.introductionPosition ?? e.firstIntroduction?.chapter?.position]},
    {text:e.currentDescription || e.description || e.lastAppearanceBeforeChapter?.description,refs:[]}
  ] : [{text:e.fullDescription || e.description || e.firstIntroduction?.description,refs:[]}]
  const seen=new Set<string>()
  return pieces.flatMap(p=>{
    const text=p.text?.trim()
    if (!text) return []
    const key=text.toLocaleLowerCase().replace(/[.!?。]+$/,'')
    if (seen.has(key)) return []
    seen.add(key)
    const refs=[...new Set(p.refs.filter((n):n is number=>typeof n==='number' && n>0 && n<=(e.throughPosition ?? Infinity)))]
    return [{text,refs}]
  })
})
function close() {
  if (viewingArt.value) {
    viewingArt.value=false
    nextTick(()=>portrait.value?.focus({preventScroll:true}))
  } else emit('close')
}
function toggleArt(){
  viewingArt.value=true
  if(modal.value) modal.value.scrollTop=0
}
onMounted(()=>{
  modal.value?.showModal()
  modal.value?.focus({preventScroll:true})
})
onBeforeUnmount(()=>modal.value?.close())
</script>

<template>
  <Teleport to="body">
    <dialog ref="modal" class="dictionary-dialog" tabindex="-1" :class="{anchored:anchor,art:viewingArt}" :style="anchor" :aria-label="name" @cancel.prevent="close" @click.self="close">
      <aside class="identity" :class="{illustrated:picture}">
        <button type="button" class="dismiss" :aria-label="viewingArt?'Back to reference':'Close reference'" @click="close"><ActionIcon name="clear"/></button>
        <template v-if="viewingArt">
          <img class="artwork" :src="artwork || picture || undefined" :alt="name+' · '+(skin?.name || 'Portrait')" width="768" :height="artwork ? 1152 : 768" />
        </template>
        <template v-else>
          <img v-if="picture" class="haze" :src="picture" alt="" aria-hidden="true"/>
          <header>
            <button v-if="picture" ref="portrait" class="portrait" type="button" :aria-label="artwork?'View full body':'View portrait'" @click="toggleArt">
              <img :src="picture" :alt="name" width="192" height="192" fetchpriority="high"/>
              <span><ActionIcon name="fullscreen"/></span>
            </button>
            <div class="person">
              <div class="kind">{{ dictionaryLabels[entry.type] || 'Term' }}<template v-if="gender"><i/>{{ gender }}</template></div>
              <h2>{{ name }}</h2>
              <div v-if="entry.originalName!==name || entry.romanization" class="original">
                <span v-if="entry.originalName!==name">{{ entry.originalName }}</span>
                <template v-if="entry.romanization && entry.romanization!==name"><i v-if="entry.originalName!==name"/><span :title="entry.romanizationLabel"><span class="sr-only">{{ entry.romanizationLabel }} </span>{{ entry.romanization }}</span></template>
              </div>
              <button v-if="skin && picture" type="button" class="skin" @click="toggleArt">
                <ActionIcon name="sparkle"/><span>{{ skin.name }} <small>· Ch. {{ skin.position }}</small></span>
              </button>
            </div>
          </header>
        </template>
        <div v-if="choices.length>1" role="group" class="skin-picker" aria-label="Display skin">
          <button type="button" class="auto" :aria-pressed="!chosen" aria-label="Auto · latest unlocked skin" title="Latest unlocked skin" @click="choose()">Auto</button>
          <button v-for="s in choices" :key="s.id" type="button" class="option" :aria-pressed="chosen?.id===s.id"
            :aria-label="s.name+' · Ch. '+s.position" :title="s.name+' · Ch. '+s.position" @click="choose(s.id)">
            <img :src="s.avatarUrl" width="36" height="36" alt=""/>
          </button>
        </div>
        <div v-if="entry.lockedSkinCount" class="locked-skins">
          <p>{{ entry.lockedSkinCount }} locked {{ entry.lockedSkinCount === 1 ? 'skin' : 'skins' }} · Keep reading to unlock</p>
          <div class="locked-list" aria-hidden="true">
            <span v-for="i in entry.lockedSkinCount" :key="i"><ActionIcon name="lock" /></span>
          </div>
        </div>
        <div v-if="viewingArt && skin" class="caption">
          <strong>{{ skin.name }}</strong> · Ch. {{ skin.position }}
          <p v-if="skin.description">{{ skin.description }}</p>
        </div>
        <template v-if="!viewingArt">
          <div class="story">
            <div v-if="aliases.length" class="aliases">
              <span>{{ aliases.length>1?'Aliases':'Alias' }}</span>
              <template v-for="(alias,index) in aliases" :key="alias.name"><b v-if="index"> · </b>{{ alias.name }}<small v-if="alias.qualifier"> ({{ alias.qualifier }})</small></template>
            </div>
            <p v-for="para in paragraphs" :key="para.text" dir="auto">{{ para.text }}<sup v-for="position in para.refs" :key="position" class="source-note" dir="ltr" :aria-label="'Chapter '+position">[ch{{ position }}]</sup></p>
            <p v-if="!paragraphs.length && skin?.description">{{ skin.description }}</p>
          </div>
        </template>
      </aside>
    </dialog>
  </Teleport>
</template>

<style scoped>
.dictionary-dialog{--panel-color:#1b1921;color-scheme:dark;position:fixed;inset:auto 0 max(12px,env(safe-area-inset-bottom));margin:0 auto;padding:0;width:min(442px,calc(100vw - 20px));max-width:none;max-height:min(84dvh,760px);border:0;border-radius:23px;background:var(--panel-color);color:#fff9f4;box-shadow:0 16px 70px #05040b75,0 0 0 1px #fff2;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;isolation:isolate;text-align:left}
.dictionary-dialog::backdrop{background:rgb(6 5 10/.54);backdrop-filter:blur(3px)}
.identity{position:relative;overflow:hidden;isolation:isolate;font:400 14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;overflow-wrap:anywhere}
.dismiss{position:absolute;z-index:3;right:6px;top:6px;width:42px;height:42px;display:grid;place-items:center;color:white;font-size:18px}
.dismiss:before,.portrait span{background:#13121999;backdrop-filter:blur(9px);border-radius:50%}
.dismiss:before{content:"";position:absolute;inset:5px;z-index:-1}
button:focus-visible{outline:2px solid #ffc392;outline-offset:-3px;border-radius:12px}
header{position:relative;display:flex;align-items:center;padding:18px 48px 0 19px}
.illustrated header{min-height:125px;padding:15px 43% 8px 18px}
.person{position:relative;z-index:1;pointer-events:none}
.person button{pointer-events:auto}
.dictionary-dialog:focus{outline:none}
.haze{position:absolute;inset:0 0 auto;width:100%;height:100%;max-height:400px;object-fit:cover;object-position:50% 35%;filter:blur(26px) saturate(1.14);opacity:.26;z-index:-2;mask-image:linear-gradient(#000 0%,transparent 99%)}
.portrait{position:absolute;z-index:0;right:0;top:0;width:56%;height:calc(100% + 14px);cursor:zoom-in}
.portrait img{width:100%;height:100%;object-fit:cover;object-position:center 30%;mask-image:linear-gradient(90deg,transparent,#000 42%),linear-gradient(black 65%,transparent 100%);mask-composite:intersect}
.portrait span{display:grid;place-items:center;position:absolute;bottom:18px;right:15px;color:white;width:26px;height:26px;font-size:13px}
.kind,.original,.skin{display:flex;gap:7px;align-items:center;flex-wrap:wrap}
.kind{font-size:11.5px;line-height:1.35;letter-spacing:.045em;font-weight:560;color:#f7cfb9}
i{width:3px;height:3px;border-radius:50%;background:currentColor;opacity:.55;flex:none}
h2{font:600 clamp(1.6rem,6.8vw,1.96rem)/1.13 Georgia,"Times New Roman",serif;letter-spacing:-.025em;margin:4px 0;color:#fff9f3;text-wrap:balance}
.original{font-size:12.5px;line-height:1.45;color:#f3ebe4c9;gap:6px}
.skin{margin-top:7px;flex-wrap:nowrap;gap:5px;font-size:12px;line-height:1.35;font-weight:550;color:#ffcead;text-align:left}
.skin svg{font-size:14px}
.skin{min-height:33px}
.skin span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.skin-picker{position:relative;display:flex;align-items:center;gap:6px;margin:4px 0 2px;padding:4px 17px;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none}
.locked-skins{position:relative;margin:8px 17px;color:#e2c7b6;font-size:12px;text-align:left}
.locked-list{display:flex;gap:6px;overflow-x:auto;overscroll-behavior-x:contain;padding:6px 0}
.locked-list span{display:grid;place-items:center;flex:none;width:40px;height:40px;border-radius:50%;border:1px dashed #ffffff40;background:#ffffff09;font-size:17px}
.skin-picker::-webkit-scrollbar{display:none}
.skin-picker button{display:grid;place-items:center;flex:0 0 auto;border:2px solid transparent;height:42px;border-radius:50%;color:#efe4db;transition:border-color .12s,background-color .12s}
.skin-picker .auto{height:34px;padding:0 10px;border-radius:18px;background:#ffffff0d;font-size:12px;font-weight:600;border-color:#ffffff20}
.skin-picker .option{width:42px}
.option img{width:34px;height:34px;object-fit:cover;border-radius:50%;background:#ffffff0c}
.skin-picker button[aria-pressed=true]{border-color:#ffb48e;color:#ffd0b5;background:#ffae881b}
.skin-picker button:focus-visible{outline:2px solid white;outline-offset:1px}
.art .skin-picker{margin:8px 0 0}
.art:has(.skin-picker) .artwork{max-height:60dvh}
@media(max-width:399px){.skin-picker{gap:4px;padding-inline:14px}.skin-picker .auto{padding-inline:8px}}
.skin small{color:#e2c7b6;font-size:11px;font-weight:400;white-space:nowrap}
.story{padding:10px 18px 17px;font-size:14px;line-height:1.47;color:#f5f1eef0}
.illustrated .story{padding-top:7px}
.aliases{font-size:12.6px;line-height:1.52;margin:0 0 9px;color:#fff4ea}
.aliases span,.aliases small{color:#c4bbc6}
.aliases small{font-size:.94em}
.aliases span{margin-right:8px;font-weight:550}
.aliases b{color:#e8cbb9aa}
.story p{margin:0;text-wrap:pretty}
.source-note{position:static;vertical-align:super;margin-inline-start:.3em;font-size:.74em;font-weight:500;letter-spacing:.01em;line-height:0;white-space:nowrap;color:#c6b6b1;font-variant-numeric:tabular-nums}
.story p+p,.caption p{margin-top:7px}
.art{max-height:92dvh;inset:0;margin:auto}
.artwork{width:100%;height:auto;max-height:70dvh;object-fit:contain;background:#100f14}
.caption{padding:13px 18px 16px;font-size:13px;color:#e5dfea}
.caption strong{color:#fff5ed;font-size:15px}
@media(min-width:640px){
  .dictionary-dialog:not(.art){inset:0;margin:auto}
  .dictionary-dialog.anchored:not(.art){inset:auto;margin:0;top:var(--top);left:var(--left);width:var(--width);max-height:min(calc(100dvh - var(--top) - 14px),760px)}
  .dictionary-dialog.anchored:not(.art)::backdrop{background:#05040b3b;backdrop-filter:none}
  .story{font-size:14.5px}
}
@media(max-width:360px){.story{padding-inline:15px;font-size:13.5px}.illustrated header{padding-left:15px}.identity h2{font-size:1.48rem}}
</style>
