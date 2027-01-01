import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const root = path.resolve(import.meta.dirname, '..')
const sourcePath = path.join(root, 'public', 'bitwise-logo.svg')
const source = await readFile(sourcePath, 'utf8')
const owl = source.match(/<g id="owl">[\s\S]*?<\/g>/)?.[0]

if (!owl) throw new Error('Could not find the owl group in the supplied logo')

const styles = source.match(/<style>[\s\S]*?<\/style>/)?.[0] ?? ''
const defs = source.match(/<defs>[\s\S]*?<\/defs>/)?.[0] ?? ''

const markSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="988 268 776 678" width="776" height="678">
${styles}
${defs}
${owl}
</svg>`

const fullSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="835 250 1081 1040" width="1081" height="1040">
${styles}
${defs}
${owl}
${source.match(/<g id="wordmark">[\s\S]*?<\/g>/)?.[0] ?? ''}
</svg>`

await mkdir(path.join(root, 'public'), { recursive: true })
await mkdir(path.join(root, 'src-tauri', 'icons'), { recursive: true })
await writeFile(path.join(root, 'public', 'brand-mark.svg'), markSvg)
await writeFile(path.join(root, 'public', 'bitwise-logo.svg'), fullSvg)

// A calm lavender field keeps the original purple monoline owl legible at
// Windows taskbar and installer sizes.
const iconBackground = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <radialGradient id="bg" cx="30%" cy="20%" r="90%">
      <stop offset="0" stop-color="#fbf8ff"/>
      <stop offset="0.52" stop-color="#f2eaff"/>
      <stop offset="1" stop-color="#e4d5ff"/>
    </radialGradient>
    <linearGradient id="halo" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#8b3ec4" stop-opacity="0.18"/>
      <stop offset="1" stop-color="#5e2596" stop-opacity="0.03"/>
    </linearGradient>
  </defs>
  <rect width="1024" height="1024" rx="220" fill="url(#bg)"/>
  <circle cx="510" cy="500" r="345" fill="url(#halo)"/>
  <circle cx="510" cy="500" r="345" fill="none" stroke="#ffffff" stroke-opacity="0.65" stroke-width="3"/>
</svg>`

const bg = await sharp(Buffer.from(iconBackground)).png().toBuffer()
const owlPng = await sharp(Buffer.from(markSvg), { density: 280 })
  .resize({ width: 790, fit: 'inside' })
  .png()
  .toBuffer()
const owlMeta = await sharp(owlPng).metadata()

const left = Math.round((1024 - (owlMeta.width ?? 440)) / 2)
const top = Math.round((1024 - (owlMeta.height ?? 690)) / 2) - 8
const sourceIcon = await sharp(bg)
  .composite([{ input: owlPng, left, top }])
  .png()
  .toBuffer()

await writeFile(path.join(root, 'src-tauri', 'icons', 'source.png'), sourceIcon)
await sharp(sourceIcon).resize(512, 512).png().toFile(path.join(root, 'public', 'app-icon.png'))
await sharp(Buffer.from(fullSvg), { density: 180 }).resize({ width: 760 }).png().toFile(path.join(root, 'public', 'bitwise-logo.png'))

console.log('Brand assets generated.')
