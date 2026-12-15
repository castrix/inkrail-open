import { describe, expect, it } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { guideFile, guidePath, guides, renderGuide } from '../shared/utils/docs'

describe('handbook',()=>{
  it('maps every guide, internal link and screenshot to shipped content',()=>{
    const pages = new Map(guides.map(g=>{
      const text = readFileSync('docs/'+guideFile(g.slug),'utf8')
      return [guidePath(g.slug),renderGuide(text).html]
    }))
    expect(pages.size).toBe(guides.length)
    expect(pages.get('/docs/hosting')).toContain('href="/watch/cloud-setup.mp4"')
    expect(pages.get('/docs/hosting')).toContain('href="/watch/baidu-setup.mp4"')
    const screenshots = new Set()
    for (const [path,html] of pages){
      expect(html).toMatch(/^<h1 /)
      expect(html).not.toContain('&lt;img')
      for (const [,target] of html.matchAll(/<a href="([^"]+)"/g)) {
        if (/^https?:/.test(target)) continue
        if (target === '/watch/cloud-setup.mp4' || target === '/watch/baidu-setup.mp4') {
          expect(existsSync('public/docs-media/' + target.split('/').pop())).toBe(true)
          expect(existsSync('server/routes' + target + '.ts')).toBe(true)
          continue
        }
        const [url,id] = target.split('#')
        expect(pages.has(url || path),path+' -> '+target).toBe(true)
        if (id) expect(pages.get(url || path)).toContain('id="'+id+'"')
      }
      for (const [,src] of html.matchAll(/<img [^>]*src="([^"]+)"/g)){
        expect(src).toMatch(/^\/docs-media\/[a-z0-9-]+\.webp$/)
        expect(existsSync('public'+src),src).toBe(true)
        screenshots.add(src)
      }
    }
    expect(screenshots.size).toBeGreaterThanOrEqual(12)
  })
  it('does not accept scripts, HTML attributes or remote Markdown images',()=>{
    const blocked=renderGuide('# Check\n\n<script>alert(1)</script>\n\n<img onerror="bad()" src="bad">\n\n![remote](https://example.invalid/test.webp)\n\n[link](javascript:alert(1))').html
    expect(blocked).not.toMatch(/<script|<img|href="javascript:/)
  })
})
