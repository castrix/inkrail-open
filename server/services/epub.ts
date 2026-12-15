import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { offlineIndex, offlineChapterBatches } from './offline-novel'

const xml = (value: string) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
const declaration = '<?xml version="1.0" encoding="UTF-8"?>'

// Add complete chapters in reading order. Small batches overlap independent
// reads/compression without keeping the entire book's text in memory.
export async function buildEpub(slug: string, progress: (done: number, total: number) => void) {
  const book = await offlineIndex(slug)
  progress(0, book.chapters.length)
  const zip = new ZipWriter(new Uint8ArrayWriter(), {useWebWorkers:false, keepOrder:true, extendedTimestamp:false, dataDescriptor:false})
  const add = (name: string, text: string) => zip.add(name, new TextReader(declaration + text))
  await zip.add('mimetype',new TextReader('application/epub+zip'),{level:0})
  await add('META-INF/container.xml','<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
  const items: string[] = [], spine: string[] = [], nav: string[] = []
  const title = xml(book.title), uid = xml('urn:inkrail:novel:' + encodeURIComponent(book.slug))
  let count = 0
  for await (const batch of offlineChapterBatches(book)) {
    await Promise.all(batch.map(async (chapter, offset) => {
      const index = count + offset
      const number = index + 1, id = 'ch' + number, file = id + '.xhtml', label = xml(chapter.title)
      items.push(`<item id="${id}" href="${file}" media-type="application/xhtml+xml"/>`)
      spine.push(`<itemref idref="${id}"/>`)
      nav.push(`<navPoint id="${id}" playOrder="${number}"><navLabel><text>${label}</text></navLabel><content src="${file}"/></navPoint>`)
      await add(file,`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${label}</title></head><body><h1>${label}</h1>${chapter.paragraphs.map(p => '<p>' + xml(p) + '</p>').join('')}</body></html>`)
    }))
    count += batch.length
    progress(count, book.chapters.length)
  }
  await add('toc.ncx',`<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${uid}"/></head><docTitle><text>${title}</text></docTitle><navMap>${nav.join('')}</navMap></ncx>`)
  await add('book.opf',`<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:identifier id="uid">${uid}</dc:identifier><dc:language>und</dc:language></metadata><manifest><item id="toc" href="toc.ncx" media-type="application/x-dtbncx+xml"/>${items.join('')}</manifest><spine toc="toc">${spine.join('')}</spine></package>`)
  const bytes = await zip.close()
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

export function epubDisposition(slug: string) {
  // WebKit can prefer the ASCII filename, even when filename* has a title.
  const fallback = slug.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'novel'
  return 'attachment; filename="' + fallback + '.epub"; filename*=UTF-8\'\'' +
    encodeURIComponent(slug).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()) + '.epub'
}
