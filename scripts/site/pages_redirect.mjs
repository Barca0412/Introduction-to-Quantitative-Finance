// The GitHub Pages site (barca0412.github.io/Introduction-to-Quantitative-Finance/) only sends
// readers on to the main site. Until 2026-12 it was a second full build; that copy passed the 1 GB
// limit of GitHub Pages and took almost half of every build.
//
//   writeRedirects({ server, out, siteUrl })   one small page per page of the server build
//
// Every page keeps its old address and opens the same page of the main site, with the query and
// the #anchor. Any other address (a PDF, an image, a page added later) is handled by 404.html.
// Feeds stay as files, since feed readers do not follow such pages; build-info.json and
// page-dates.json stay because deploy-site.yml reads them.
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { AI_DIR } from './ai_copies.mjs'
import { dirname, join, relative } from 'node:path'

export const PAGES_BASE = '/Introduction-to-Quantitative-Finance/'
/** GitHub Pages serves at most 1 GB; the redirect pages should stay far below it. */
export const PAGES_LIMIT = 200e6
const KEEP = ['page-dates.json']
const HEAD_BYTES = 16384

const escape = (text) => text.replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const TEXT = {
  zh: { lang: 'zh-CN', title: 'AI+金融开放平台', moved: '本页已移至主站：' },
  en: { lang: 'en', title: 'AI + Finance Open Platform', moved: 'This page has moved to the main site:' },
}
const languageOf = (file) => (file.startsWith('en/') || file === 'en.html' ? 'en' : 'zh')

/** Site path of a built file: a/index.html -> /a/, a/b.html -> /a/b (the site has clean URLs). */
export function pagePath(file) {
  const path = file.replaceAll('\\', '/').replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '')
  return `/${path.split('/').map(encodeURIComponent).join('/')}`
}

const page = ({ lang, title }, { canonical = '', script, body }) => `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title>${canonical}
<script>${script}</script>
</head><body style="font:16px/1.7 system-ui,sans-serif;max-width:40em;margin:4em auto;padding:0 20px">${body}</body></html>
`

export function redirectPage(url, { language = 'zh', title = '' } = {}) {
  const text = TEXT[language]
  const href = escape(url)
  return page({ lang: text.lang, title: title || text.title }, {
    // Without scripts the reader still gets there, only without the query and the anchor.
    canonical: `\n<link rel="canonical" href="${href}">\n<noscript><meta http-equiv="refresh" content="0;url=${href}"></noscript>`,
    script: `location.replace(${JSON.stringify(url).replace(/</g, '\\u003c')}+location.search+location.hash)`,
    body: `<p>${text.moved} <a href="${href}">${href}</a></p>`,
  })
}

export function notFoundPage(siteUrl, base = PAGES_BASE) {
  const home = `${siteUrl}/`
  return page(TEXT.zh, {
    script: `(function(b,p){location.replace(${JSON.stringify(siteUrl)}+(p.indexOf(b)===0?p.slice(b.length-1):'/')+location.search+location.hash)})(${JSON.stringify(base)},location.pathname)`,
    body: `<p>${TEXT.zh.moved} <a href="${home}">${home}</a></p>`,
  })
}

function titleOf(file) {
  const buffer = Buffer.alloc(HEAD_BYTES)
  const fd = openSync(file, 'r')
  try {
    const text = buffer.subarray(0, readSync(fd, buffer, 0, HEAD_BYTES, 0)).toString('utf8')
    // The title is already escaped in the built page.
    return text.match(/<title>([^<]*)<\/title>/)?.[1].trim() || ''
  } finally { closeSync(fd) }
}

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) yield* files(file)
    else yield file
  }
}

export function writeRedirects({ server, out, siteUrl, base = PAGES_BASE }) {
  const site = siteUrl.replace(/\/+$/, '')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  let pages = 0, kept = 0, bytes = 0
  const write = (file, text) => {
    const target = join(out, file)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, text)
    bytes += Buffer.byteLength(text)
  }
  for (const source of files(server)) {
    const file = relative(server, source).replaceAll('\\', '/')
    // The copies for AI crawlers (scripts/site/ai_copies.mjs) are internal: the server never serves
    // them at this address, so they get no redirect.
    if (file === '404.html' || file.startsWith(`${AI_DIR}/`)) continue
    if (file.endsWith('.html')) {
      write(file, redirectPage(site + pagePath(file), { language: languageOf(file), title: titleOf(source) }))
      pages += 1
    } else if (KEEP.includes(file) || /(^|\/)feed\.xml$/.test(file)) {
      mkdirSync(dirname(join(out, file)), { recursive: true })
      copyFileSync(source, join(out, file))
      kept += 1
    }
  }
  if (!existsSync(join(out, 'index.html'))) throw new Error(`No home page in the server build: ${server}`)
  write('404.html', notFoundPage(site, base))
  if (bytes > PAGES_LIMIT) throw new Error(`The GitHub Pages redirects are ${(bytes / 1e6).toFixed(0)} MB, above ${PAGES_LIMIT / 1e6} MB`)
  return { pages, kept, bytes }
}
