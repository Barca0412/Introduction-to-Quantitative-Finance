import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import vm from 'node:vm'
import { PAGES_BASE, notFoundPage, pagePath, redirectPage, writeRedirects } from '../pages_redirect.mjs'

const SITE = 'https://quant.hfthnu.com'
/** Where the page's script sends a reader who opened it at `address`. */
function follow(html, address) {
  const { pathname, search, hash } = new URL(address)
  let to = null
  vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], { location: { pathname, search, hash, replace: (url) => { to = url } } })
  return to
}
const old = (path) => `https://barca0412.github.io${PAGES_BASE}${path}`

test('built files map to the main site\'s clean addresses', () => {
  assert.equal(pagePath('index.html'), '/')
  assert.equal(pagePath('en/index.html'), '/en/')
  assert.equal(pagePath('arxiv/papers.html'), '/arxiv/papers')
  assert.equal(pagePath('arxiv/paper/2612.00001/index.html'), '/arxiv/paper/2612.00001/')
  assert.equal(pagePath('library/报告.html'), '/library/%E6%8A%A5%E5%91%8A')
})

test('a redirect page opens the same page with its query and anchor, and works without scripts', () => {
  const html = redirectPage(`${SITE}/capital/`, { title: '资本 &amp; 产业' })
  assert.equal(follow(html, old('capital/?company=ramp#deals')), `${SITE}/capital/?company=ramp#deals`)
  assert.match(html, /<link rel="canonical" href="https:\/\/quant\.hfthnu\.com\/capital\/">/)
  assert.match(html.split('</head>')[0], /<noscript><meta http-equiv="refresh" content="0;url=https:\/\/quant\.hfthnu\.com\/capital\/"><\/noscript>/)
  assert.match(html, /<title>资本 &amp; 产业<\/title>/)
  assert.match(redirectPage(`${SITE}/en/`, { language: 'en' }), /<html lang="en">[\s\S]*This page has moved/)
})

test('the 404 page keeps any other address and never leaves the main site', () => {
  const html = notFoundPage(SITE)
  assert.equal(follow(html, old('files/a.pdf?x=1#page=3')), `${SITE}/files/a.pdf?x=1#page=3`)
  assert.equal(follow(html, 'https://barca0412.github.io/other'), `${SITE}/`)
  assert.equal(new URL(follow(html, old('/evil.example/x'))).origin, SITE)
})

test('every page of the build gets a redirect; only feeds and page dates are copied', () => {
  const root = mkdtempSync(join(tmpdir(), 'pages-redirect-'))
  try {
    const server = join(root, 'server'), out = join(root, 'pages')
    const put = (dir, file, text) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text) }
    for (const file of ['index.html', 'about.html', '404.html', 'en/index.html', 'en/arxiv/papers.html', '__ai/index.html', '__ai/arxiv/papers.html']) put(server, file, `<html><head><title>T ${file}</title></head></html>`)
    for (const file of ['arxiv/feed.xml', 'en/arxiv/feed.xml', 'page-dates.json', 'sitemap.xml', 'assets/app.js', 'data/v1/catalog.json']) put(server, file, file)
    put(out, 'stale.html', 'from an older build')
    const made = writeRedirects({ server, out, siteUrl: `${SITE}/` })
    assert.deepEqual([made.pages, made.kept], [4, 3])
    assert.equal(follow(readFileSync(join(out, 'en/arxiv/papers.html'), 'utf8'), old('en/arxiv/papers')), `${SITE}/en/arxiv/papers`)
    assert.match(readFileSync(join(out, 'about.html'), 'utf8'), /<title>T about\.html<\/title>/)
    assert.equal(readFileSync(join(out, 'arxiv/feed.xml'), 'utf8'), 'arxiv/feed.xml')
    assert.match(readFileSync(join(out, '404.html'), 'utf8'), /location\.pathname/)
    // The data and the sitemap live on the main site only (and pages behind a login stay there).
    for (const file of ['stale.html', 'sitemap.xml', 'assets/app.js', 'data/v1/catalog.json', '__ai/index.html', '__ai/arxiv/papers.html']) assert.ok(!existsSync(join(out, file)), file)
    rmSync(join(server, 'index.html'))
    assert.throws(() => writeRedirects({ server, out, siteUrl: SITE }), /No home page/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
