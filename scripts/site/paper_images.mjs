// Share images of the FinPaperRadar paper pages: one 1200×630 PNG per paper at
// docs/public/og/paper/<slug>.png, named as og:image and twitter:image by config.ts.
// Search apps (Google Discover) and link previews show a page's own large image; a site-wide
// cover is treated as a logo. Both languages of a paper share one image: the title is English.
//
// The text is drawn as outlines (opentype.js) with the site's own fonts, made static at one
// weight in scripts/site/og-fonts/ (SIL Open Font License: Source Serif 4 by Adobe, Jost by
// Owen Earl), so the image does not depend on the fonts installed on the build machine.
// A rendered image is kept in node_modules/.cache/paper-og/ under the hash of its SVG: the
// second build of build_dual.mjs, and local rebuilds, only copy. deploy-site.yml carries that
// folder from one deployment to the next.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import opentype from 'opentype.js'
import sharp from 'sharp'
import { loadRadar, DATA_DIR } from './paper_pages.mjs'
import { paperSlug } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'

const here = (path) => fileURLToPath(new URL(path, import.meta.url))
export const OUT_DIR = here('../../docs/public/og/paper/')
const CACHE_DIR = here('../../node_modules/.cache/paper-og/')
const FONTS = {
  serif: opentype.loadSync(here('./og-fonts/SourceSerif4-Semibold.ttf')),
  sans: opentype.loadSync(here('./og-fonts/Jost-Regular.ttf')),
  bold: opentype.loadSync(here('./og-fonts/Jost-SemiBold.ttf')),
}
// tokens.css: --ink, --accent, and the dark theme's --surface, --ink, --muted, --rule.
const C = { bg: '#0d2a1c', accent: '#f6e016', surface: '#20372a', text: '#f7f7f7', muted: '#b7c8bc', rule: '#3c5143' }
export const W = 1200
export const H = 630
const PAD = 72
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const GREEK = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma sigma tau upsilon phi chi psi omega'.split(' ')
/** A character the fonts lack, in letters they have: hyphens as '-', Greek letters by name. */
function spelt(ch) {
  if (/[‐‑‒−]/.test(ch)) return '-'
  const greek = ch.codePointAt(0) - 0x3b1
  if (greek >= 0 && greek < GREEK.length) return GREEK[greek]
  return ch.normalize('NFKD').replace(/[̀-ͯ]/g, '')
}

/** The text with every character the font lacks spelt in characters it has, or dropped. TeX dollars go. */
export function drawable(font, text) {
  return [...String(text || '').replace(/\$([^$]*)\$/g, '$1').replace(/\s+/g, ' ').trim()].map((ch) => {
    if (ch === ' ' || font.charToGlyphIndex(ch) > 0) return ch
    const plain = spelt(ch)
    return [...plain].every((c) => font.charToGlyphIndex(c) > 0) ? plain : ''
  }).join('').replace(/\s+/g, ' ').trim()
}
const width = (font, text, size) => font.getAdvanceWidth(text, size, { kerning: true })
const path = (font, text, x, y, size, fill) => `<path fill="${fill}" d="${font.getPath(text, x, y, size, { kerning: true }).toPathData(1)}"/>`

/** Words of `text` in lines no wider than `max` at `size`; null when they need more than `lines`. */
export function wrap(font, text, size, max, lines) {
  const out = []
  let line = ''
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (width(font, next, size) <= max) { line = next; continue }
    if (line) out.push(line)
    line = word
    if (width(font, word, size) > max || out.length >= lines) return null
  }
  if (line) out.push(line)
  return out.length <= lines ? out : null
}

/** The title in the largest size that fits four lines, else cut with an ellipsis at the smallest. */
export function fitTitle(text, max = W - 2 * PAD) {
  for (const size of [68, 62, 56, 50, 46, 42]) {
    const lines = wrap(FONTS.serif, text, size, max, size >= 56 ? 3 : 4)
    if (lines) return { size, lines }
  }
  const size = 42
  const words = text.split(' ')
  for (let n = words.length - 1; n > 0; n -= 1) {
    const lines = wrap(FONTS.serif, `${words.slice(0, n).join(' ').replace(/[\s,;:.–—-]+$/, '')}…`, size, max, 4)
    if (lines) return { size, lines }
  }
  return { size, lines: [text.slice(0, 60) + '…'] }
}

const englishDate = (iso) => {
  const [y, m, d] = String(iso || '').split('-').map(Number)
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : ''
}

/** The SVG of one paper's image. `paper`: { id, title, date, isArxiv, core, venue, topics }. */
export function paperSvg(paper) {
  const parts = []
  // Header: the radar's name with the site's yellow dot, and the site's address.
  parts.push(`<circle cx="${PAD + 9}" cy="${PAD + 1}" r="9" fill="${C.accent}"/>`)
  parts.push(path(FONTS.bold, 'FinPaperRadar', PAD + 30, PAD + 10, 28, C.text))
  const host = 'quant.hfthnu.com'
  parts.push(path(FONTS.sans, host, W - PAD - width(FONTS.sans, host, 26), PAD + 10, 26, C.muted))
  // Date, where it comes from, and the core mark.
  const meta = [englishDate(paper.date), paper.isArxiv ? `arXiv ${paper.id}` : drawable(FONTS.sans, paper.venue)].filter(Boolean).join('  ·  ')
  let y = 172
  parts.push(path(FONTS.sans, meta, PAD, y, 28, C.muted))
  if (paper.core) {
    const x = PAD + width(FONTS.sans, meta, 28) + 22
    parts.push(`<rect x="${x}" y="${y - 27}" width="${width(FONTS.bold, 'Core', 24) + 46}" height="38" rx="8" fill="${C.accent}"/>`)
    parts.push(`<circle cx="${x + 17}" cy="${y - 8}" r="6" fill="${C.bg}"/>`)
    parts.push(path(FONTS.bold, 'Core', x + 31, y, 24, C.bg))
  }
  // The title, in the page's serif.
  const { size, lines } = fitTitle(drawable(FONTS.serif, paper.title))
  const lead = Math.round(size * 1.2)
  y = 172 + 40 + size
  for (const line of lines) { parts.push(path(FONTS.serif, line, PAD, y, size, C.text)); y += lead }
  // Research areas and methods as tags along the bottom, as many as fit on one line.
  let x = PAD
  for (const topic of paper.topics || []) {
    const label = drawable(FONTS.sans, topic)
    const w = width(FONTS.sans, label, 24) + 36
    if (!label || x + w > W - PAD) break
    parts.push(`<rect x="${x}" y="${H - PAD - 44}" width="${w}" height="44" rx="8" fill="${C.surface}" stroke="${C.rule}" stroke-width="1.5"/>`)
    parts.push(path(FONTS.sans, label, x + 18, H - PAD - 14, 24, C.text))
    x += w + 12
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${C.bg}"/>${parts.join('')}</svg>`
}

/** The image content of every paper the radar shows: [{ slug, paper }]. */
export function imageList(dir = DATA_DIR) {
  const radar = loadRadar(dir)
  if (!radar) return []
  const tax = radar.taxonomy
  const name = (group, id) => { const t = (tax[group] || []).find((e) => e.id === id); return t?.en || t?.zh || '' }
  return radar.papers.map(({ record }) => ({
    slug: paperSlug(record.id),
    paper: {
      id: record.id, title: record.t || record.id, date: record.d || '', isArxiv: record.ar === 1, core: record.r === 3,
      venue: record.v?.n || '',
      topics: [...(record.fd || []).map((id) => name('finance_domains', id)), ...(record.m || []).map((id) => name('methods', id))]
        .filter((n, i, all) => n && n !== 'none' && all.indexOf(n) === i),
    },
  }))
}

/** Writes every image (from the cache where the same SVG was rendered before); removes images, and cached ones, no longer used. */
export async function writeImages({ dir = DATA_DIR, out = OUT_DIR, cache = CACHE_DIR } = {}) {
  const list = imageList(dir)
  if (!list.length) { console.warn('[paper images] no radar data; no paper images'); return { written: 0, rendered: 0 } }
  mkdirSync(out, { recursive: true })
  mkdirSync(cache, { recursive: true })
  let rendered = 0
  const used = new Set()
  for (const { slug, paper } of list) {
    const svg = paperSvg(paper)
    const name = `${createHash('sha256').update(svg).digest('hex').slice(0, 32)}.png`
    const cached = join(cache, name)
    used.add(name)
    if (!existsSync(cached)) {
      const png = await sharp(Buffer.from(svg)).png({ palette: true, colours: 64, compressionLevel: 9, effort: 7 }).toBuffer()
      writeFileSync(cached, png)
      rendered += 1
    }
    copyFileSync(cached, join(out, `${slug}.png`))
  }
  const keep = new Set(list.map(({ slug }) => `${slug}.png`))
  for (const file of readdirSync(out)) if (!keep.has(file)) rmSync(join(out, file))
  for (const file of readdirSync(cache)) if (!used.has(file)) rmSync(join(cache, file))
  return { written: list.length, rendered }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const started = Date.now()
  const { written, rendered } = await writeImages()
  if (written) console.log(`[paper images] ${written} images in docs/public/og/paper/ (${rendered} rendered) in ${((Date.now() - started) / 1000).toFixed(1)}s`)
}
