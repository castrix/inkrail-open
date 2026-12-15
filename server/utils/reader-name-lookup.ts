// Only narrow the dictionary. Word boundaries and overlapping links are still
// resolved by the reader, so this must agree with case-insensitive includes().
export function readerNameLookup(text: string, entryCount: number) {
  const folded = text.replace(/\r/g, '').toLocaleLowerCase()
  // Small lists don't justify an index. Bound the extra memory on very long imports.
  if (entryCount < 128 || folded.length > 128 * 1024) {
    return (name: string) => folded.includes(name.toLocaleLowerCase())
  }

  // Index each pair of UTF-16 code units without allocating a substring per
  // position. startsWith checks the entire alias at each possible match.
  const pair = (s: string, i: number) => s.charCodeAt(i) * 65536 + s.charCodeAt(i + 1)
  const positions = new Map<number, number[]>()
  for (let i = 0; i + 1 < folded.length; i++) {
    const key = pair(folded, i)
    const offsets = positions.get(key)
    if (offsets) offsets.push(i)
    else positions.set(key, [i])
  }
  return (name: string) => {
    const key = name.toLocaleLowerCase()
    if (key.length < 2) return folded.includes(key)
    return positions.get(pair(key, 0))?.some(i => folded.startsWith(key, i)) ?? false
  }
}
