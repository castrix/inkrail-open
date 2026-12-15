// The catalog updates these numbers and states independently of the book text.
// Unknown formats stay in the translation prompt and participate in its key.
const number = new Intl.NumberFormat('id-ID')
const statusNames = new Map([
  ['連載', 'Bersambung'], ['連載中', 'Bersambung'], ['连载', 'Bersambung'], ['连载中', 'Bersambung'],
  ['ongoing', 'Bersambung'], ['全本', 'Tamat'], ['完結', 'Tamat'], ['完结', 'Tamat'],
  ['completed', 'Tamat'], ['hiatus', 'Hiatus']
])

function countLabel(label: string) {
  if (!label) return ''
  const chinese = /^(\d+(?:\.\d{1,4})?)\s*([萬万億亿]?)\s*字$/.exec(label)
  const english = /^(\d+|\d{1,3}(?:,\d{3})+)\s+(characters?|words?)$/i.exec(label)
  if (!chinese && !english) return
  const scale = chinese?.[2] ? ('萬万'.includes(chinese[2]) ? 10_000 : 100_000_000) : 1
  const count = Number((chinese || english)![1]!.replaceAll(',', '')) * scale
  const whole = Math.round(count)
  if (!Number.isSafeInteger(whole) || Math.abs(count - whole) > 0.00001) return
  const unit = english?.[2]?.toLowerCase().startsWith('word') ? 'kata' : 'karakter'
  return number.format(whole) + ' ' + unit
}

export function indonesianLabels(input: { wordCountLabel: string | null, sourceStatus: string | null }) {
  const status = input.sourceStatus?.trim().toLowerCase()
  return {
    wordCountLabel: countLabel(input.wordCountLabel?.trim().normalize('NFKC') || ''),
    sourceStatus: status ? statusNames.get(status) : ''
  }
}
