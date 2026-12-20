import MarkdownIt from 'markdown-it'

export const guides = [
  { slug: 'start', title: 'Get started', section: 'Start here', icon: 'guide', summary: 'Install Inkrail, add a source and open your first book.' },
  { slug: 'library', title: 'Organize your library', section: 'Reading', icon: 'library', summary: 'Bookshelves, filters, private tabs and the Recycle Bin.' },
  { slug: 'browse', title: 'Browse & extensions', section: 'Reading', icon: 'browse', summary: 'Sources, repository trust, languages and updates.' },
  { slug: 'reading', title: 'Read & download', section: 'Reading', icon: 'novels', summary: 'Chapter lists, Sync now, Indonesian translations and EPUB.' },
  { slug: 'character-art', title: 'Dictionary & character art', section: 'Reading', icon: 'guide', summary: 'Look up names and illustrations up to your reading position.' },
  { slug: 'workspace', title: 'Workspace & Daily sync', section: 'On the host', icon: 'workspace', summary: 'Jobs, worker limits, schedules and failed downloads.' },
  { slug: 'hosting', title: 'Settings & Apps', section: 'On the host', icon: 'settings', summary: 'HTTPS by IP, cloud backups, Cloudflare R2, Baidu, CDN, browser sessions and local services.' },
  { slug: 'archives', title: 'Import archives', section: 'On the host', icon: 'folder', summary: 'ZIP, CBZ and other files on the host computer.' },
  { slug: 'launcher', title: 'Windows setup', section: 'On the host', icon: 'grid', summary: 'The tray app, access from a phone and updates.' },
  { slug: 'extensions', title: 'Source SDK', section: 'For developers', icon: 'extension', summary: 'Build a novel, manga, forum or Reels extension and publish signed packages.' },
  { slug: 'architecture', title: 'How sources run', section: 'For developers', icon: 'repositories', summary: 'Source processes, storage and the worker API.' },
  { slug: 'release', title: 'Prepare a release', section: 'For developers', icon: 'lock', summary: 'Build, verify and package Inkrail Open.' }
] as const

export const guidePath = (slug: string) => slug ? '/docs/' + slug : '/docs'
export const guideFile = (slug: string) => (!slug || slug === 'start' ? 'README' : slug) + '.md'
const github = 'https://github.com/castrix/inkrail-open/blob/main/'
export const guideSource = (slug: string) => github + 'docs/' + guideFile(slug)
const headingId = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-')
const md = new MarkdownIt({ html: false, linkify: false })
const escape = md.utils.escapeHtml

function resolveLink(url: string) {
  if (url.startsWith('#')) return url
  const [file, anchor] = url.split('#')
  const guide = guides.find(g => guideFile(g.slug) === file.replace(/^\.\//, ''))
  if (guide) return guidePath(guide.slug) + (anchor ? '#' + anchor : '')
  if (url === '../public/docs-media/baidu-setup.mp4') return '/watch/baidu-setup.mp4'
  if (url === '../public/docs-media/cloud-setup.mp4') return '/watch/cloud-setup.mp4'
  if (url.startsWith('../')) return github + url.slice(3)
  return url
}

md.renderer.rules.link_open = (tokens, i, options, env, renderer) => {
  const token = tokens[i]
  const href = resolveLink(String(token.attrGet('href') || ''))
  token.attrSet('href', href)
  if (/^https?:/.test(href)) {
    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noopener noreferrer')
  }
  return renderer.renderToken(tokens, i, options)
}

const defaultFence = md.renderer.rules.fence!
md.renderer.rules.fence = (tokens, i, options, env, renderer) => {
  const token = tokens[i]
  const value = token.content.trim()
  const label = /^https:\/\/\S+$/.test(value) ? 'Copy URL' : /^[\da-f]{64}$/i.test(value) ? 'Copy hash' : ''
  if (token.info.trim() !== 'text' || !label) return defaultFence(tokens,i,options,env,renderer)
  return `<div class="guide-value"><code>${escape(value)}</code><button type="button" class="guide-copy" aria-live="polite">${label}</button></div>\n`
}

md.renderer.rules.image = (tokens, i) => {
  const token = tokens[i]
  const src = String(token.attrGet('src') || '')
  const alt = escape(token.content)
  if (!/^\.\.\/public\/docs-media\/[a-z0-9-]+\.webp$/.test(src)) return alt
  const path = src.slice('../public'.length)
  return `<button type="button" class="guide-shot" aria-label="Enlarge ${alt}"><img loading="lazy" decoding="async" width="804" height="1748" src="${path}" alt="${alt}"><span>Enlarge</span></button>`
}

// Only repository Markdown is passed in. Raw HTML is disabled for the app view.
export function renderGuide(source: string) {
  // GitHub accepts a width on an image tag. Convert only our exact screenshot syntax.
  const markdown = source.replace(/<img src="(\.\.\/public\/docs-media\/[a-z0-9-]+\.webp)" width="238" alt="([^"<>[\]]+)">/g, '![$2]($1)')
  const tokens = md.parse(markdown, {})
  const sections: { id: string, label: string }[] = []
  const used = new Set<string>()
  tokens.forEach((token, i) => {
    if (token.type !== 'heading_open') return
    const label = tokens[i+1].content
    const initial = headingId(label)
    let id = initial
    for (let n = 1; used.has(id); n++) id = initial + '-' + n
    used.add(id)
    token.attrSet('id', id)
    if (token.tag === 'h2') sections.push({ id, label })
  })
  return { html: md.renderer.render(tokens, md.options, {}), sections }
}
