// Reject recognizable claims that do not have corresponding evidence. The
// worker can then fill that gap on its next pass, with no manual profile edits.
const anchors:[RegExp,RegExp][]=[
  [/\b(?:ber)?(?:rambut\w*|hair\w*|blond\w*|brunette|bald|botak|pirang|cepak)\b/iu,/髮|头发|发[色型丝]|[白黑紅红金銀银长短蓝棕]发|寸頭|寸头|禿|秃|光頭|光头|(?:萬千|万千|三千|一頭|一头)青[絲丝](?![綢绸線线帶带])/],
  [/\b(?:ber)?(?:mata(?:nya)?|eyes?|eyed|iris)\b/iu,/眼|眸|瞳/],
  [/\b(?:ber)?(?:telinga\w*|ears?|eared)\b/iu,/耳/],
  [/\b(?:ber)?(?:kulit\w*|skin\w*|complexion)\b/iu,/皮|膚|肤|肌|白皙|黝黑/],
  [/\b(?:kekar|berotot|muscular|bulky|brawny)\b/iu,/魁梧|肌肉|壯|壮|健碩|健硕|結實|结实|粗大|精悍/],
  [/\b(?:scar\w*|bekas luka)\b/iu,/傷|伤|疤|痕/],
  [/\b(?:years? old|tahun)\b/iu,/年|歲|岁/]
]
// Scene-wide clues and costume terms cannot by themselves substantiate a
// body type. Check the worker's short, verbatim quotes, not the whole scene.
const physicalAnchors:[RegExp,RegExp][]=[
  [/\b(?:petite|slim|slender|ramping|mungil|langsing|kurus|ringkih|bertubuh (?:kecil|ringan)|tubuh(?:nya)? (?:kecil|ringan))\b/iu,/纖|纤|瘦|苗條|苗条|嬌小|娇小|小巧|身材|輕盈|轻盈|身形|身段|高挑/],
  [/\b(?:tall|jangkung|semampai|tinggi)\b/iu,/身高|身形|身材|高挑|高大|修長|修长|個子|个子/],
  [/\b(?:blond\w*|pirang)\b/iu,/金|淡黃|淡黄/],
  [/\b(?:curls?|curly|ikal|keriting)\b/iu,/卷|捲|波浪/],
  [/\b(?:lips?|bibir\w*)\b/iu,/唇|嘴/],
  [/\b(?:blue|biru)\b/iu,/藍|蓝|碧|青/],
  [/\b(?:brown|chestnut|cokelat|coklat)\b/iu,/棕|褐|栗|咖啡/]
]
export function verifiedTraits(quote:string,description:string) {
  const physical=description.replace(/\b(?:baju|pakaian|celana|sepatu|ikat pinggang|jaket|jubah|sarung tangan|rompi|zirah) kulit\b/giu,'')
  return supportedAppearance(quote,physical) && physicalAnchors.every(([claim,support])=>!claim.test(physical) || support.test(quote))
}
// Tie descriptive words to the sentence introducing the subject and at
// most one continuation. A later introduction often describes someone else.
export function subjectPassages(text:string, name:string, at?:number) {
  if (!name) return []
  const sentences=[...text.matchAll(/[^。！？!?\n]+?(?:[。！？!?]+|\.(?=\s+\p{Lu})|\n|$)/gu)]
  return sentences.flatMap((s,i)=>{
    if (!s[0].includes(name) || (at!==undefined && (s.index>at || s.index+s[0].length<=at))) return []
    const end=sentences[i+1] || s
    return [text.slice(s.index,end.index+end[0].length).trim()]
  })
}

export function supportedAppearance(quote:string, description:string, name?:string) {
  if (!/\p{Script=Han}/u.test(quote) || /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(quote)) return true
  const key=name?.replace(/\s+/g,'')
  const spelling=key && !quote.includes(key) ? key.split(/[.·．•・]/)[0] : key
  const spans=spelling ? subjectPassages(quote,spelling) : [quote]
  return spans.some(span=>anchors.every(([claim,evidence])=>!claim.test(description) || evidence.test(span)))
}
