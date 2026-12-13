export function markdownParagraphs(markdown: string | null) {
  if (!markdown) return { title: '', paragraphs: [] as string[] }
  const parts = markdown.replace(/\r/g, '').split(/\n{2,}/).map(value => value.trim()).filter(Boolean)
  return { title: parts.shift()?.replace(/^#\s*/, '') || '', paragraphs: parts }
}
