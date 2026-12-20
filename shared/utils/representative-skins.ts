/** Pick a small chronological set spanning the book, keeping the introduction and newest look. */
export function representativeSkins<T extends {introducedAtPosition:number}>(rows:T[],count:number) {
  const sorted=[...rows].sort((a,b)=>a.introducedAtPosition-b.introducedAtPosition)
  if (count<1 || !sorted.length) return []
  if (count===1) return sorted.slice(0,1)
  if (sorted.length<=count) return sorted
  const chosen=[sorted.at(-1)!]
  if (count>=2) chosen.push(sorted[0]!)
  const distance=(r:T)=>Math.min(...chosen.map(other=>Math.abs(other.introducedAtPosition-r.introducedAtPosition)))
  while (chosen.length<count) {
    const next=sorted.filter(r=>!chosen.includes(r)).sort((a,b)=>distance(b)-distance(a))[0]
    if (!next) break
    chosen.push(next)
  }
  return chosen.sort((a,b)=>a.introducedAtPosition-b.introducedAtPosition)
}
