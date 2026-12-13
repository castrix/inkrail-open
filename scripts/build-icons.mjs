// Rebuild the static app icons from the animated header's resting pose.
// Run node scripts/build-icons.mjs after editing the artwork.
import { readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

const source = await readFile(new URL('../components/InkrailPortrait.vue', import.meta.url), 'utf8')
const drawing = source.match(/<svg [^>]*>([\s\S]+?)<\/svg>/)?.[1]
if (!drawing) throw new Error('Missing Inkrail portrait')

function artwork(padding, square = false) {
  const side = 1254 + padding * 2
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="-${padding} -${padding} ${side} ${side}" fill="#ffaf89">
    <title>Inkrail</title>
    <rect x="-${padding}" y="-${padding}" width="${side}" height="${side}" rx="${square ? 0 : 272}" fill="#171620" />${drawing.trimEnd()}
</svg>\n`
}

const asset = name => new URL('../public/' + name, import.meta.url)
const png = (svg, size) => sharp(Buffer.from(svg), { density: 288 }).resize(size).png().toBuffer()
const mark = artwork(42)
await writeFile(asset('icon.svg'), mark)
await writeFile(asset('apple-touch-icon.png'), await png(artwork(102, true), 180))

// ICO directory followed by one transparent PNG at each native size.
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const directory = Buffer.alloc(6 + 16 * sizes.length)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(sizes.length, 4)
const icons = [directory]
let offset = directory.length
for (const [index, size] of sizes.entries()) {
  const icon = await png(mark, size)
  const entry = 6 + 16 * index
  directory[entry] = directory[entry + 1] = size === 256 ? 0 : size
  directory.writeUInt16LE(1, entry + 4)
  directory.writeUInt16LE(32, entry + 6)
  directory.writeUInt32LE(icon.length, entry + 8)
  directory.writeUInt32LE(offset, entry + 12)
  icons.push(icon)
  offset += icon.length
}
await writeFile(asset('favicon.ico'), Buffer.concat(icons))
