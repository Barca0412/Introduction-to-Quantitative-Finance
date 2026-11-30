import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { siteBase, siteOrigin, redirectPage, writeSeoFiles, LLMS_SECTIONS } from '../seo.mjs'
import { METHOD_ROUTES, LEGACY_ROUTES } from '../routes.mjs'
import { TEXT as LIBRARY_TEXT, renderPage as renderLibraryPage } from '../gen_library.mjs'
import { LOCALES } from '../../../docs/.vitepress/locales.mjs'
import { ROOT } from '../lib.mjs'

test('mirror resources use its own base while canonical stays at the main origin', () => {
  for (const base of ['/', '/Introduction-to-Quantitative-Finance/']) {
    const html = redirectPage('resources/method-factors', base, 'https://quant.hfthnu.com')
    assert.ok(html.includes('href="https://quant.hfthnu.com/resources/method-factors"'))
    assert.ok(html.includes(`location.replace("${base}resources/method-factors" + location.search + location.hash)`))
  }
})
test('every former wiki and older route redirects directly to a resource destination', () => {
  assert.equal(Object.keys(METHOD_ROUTES).length, 11)
  assert.ok(Object.values(LEGACY_ROUTES).every(path => path.startsWith('resources/')))
  const root = mkdtempSync(join(tmpdir(), 'quant-seo-'))
  try {
    writeSeoFiles(root, '/mirror/', 'https://quant.hfthnu.com')
    assert.match(readFileSync(join(root, 'wiki/factors/index.html'), 'utf8'), /\/mirror\/resources\/method-factors/)
    assert.match(readFileSync(join(root, 'robots.txt'), 'utf8'), /https:\/\/quant.hfthnu.com\/sitemap.xml/)
    assert.doesNotMatch(readFileSync(join(root, 'llms.txt'), 'utf8'), /项目式|免费数据|barca0412.github.io/)
  } finally { rmSync(root, { recursive: true }) }
})
test('deployment origin and asset base cannot be accidentally conflated', () => {
  assert.equal(siteBase(), '/Introduction-to-Quantitative-Finance/')
  assert.equal(siteOrigin(), 'https://quant.hfthnu.com')
  assert.throws(() => siteOrigin('https://quant.hfthnu.com/mirror/'))
  assert.throws(() => siteBase('https://quant.hfthnu.com/'))
})
test('llms.txt lists every English page under /en/ and keeps the Chinese section', () => {
  const root = mkdtempSync(join(tmpdir(), 'quant-seo-'))
  try {
    writeSeoFiles(root, '/', 'https://quant.hfthnu.com')
    const llms = readFileSync(join(root, 'llms.txt'), 'utf8')
    assert.match(llms, /- 首页：https:\/\/quant.hfthnu.com\/\n/)
    assert.match(llms, /## English version/)
    for (const path of ['en/', 'en/tutorials/', 'en/resources/', 'en/library/', 'en/arxiv/', 'en/arxiv/papers', 'en/contact', 'en/about']) {
      assert.ok(llms.includes(`https://quant.hfthnu.com/${path}\n`), `llms.txt lists /${path}`)
    }
    assert.ok(llms.indexOf('## English version') < llms.indexOf('## 引用'))
    // Legacy redirects are for old Chinese URLs only.
    assert.match(readFileSync(join(root, 'guide/index.html'), 'utf8'), /lang="zh-CN"/)
    assert.ok(!existsSync(join(root, 'en', 'guide')))
  } finally { rmSync(root, { recursive: true }) }
})
test('every non-root language has an llms.txt section and library page text', () => {
  for (const locale of LOCALES) {
    if (locale.prefix) assert.ok(LLMS_SECTIONS[locale.code], `LLMS_SECTIONS.${locale.code}`)
    assert.ok(LIBRARY_TEXT[locale.code], `gen_library.mjs TEXT.${locale.code}`)
  }
})
test('English library pages translate the page text but keep Chinese folder names and anchors', () => {
  const x = LIBRARY_TEXT.en
  const files = ['a.pdf', 'b.pdf'].map((f) => join(ROOT, '资料', '卖方金工研报', '华泰人工智能', f))
  const md = renderLibraryPage(x, { title: 'Sell-side quant reports', description: 'A: b', intro: 'Intro.' }, files, 2)
  assert.match(md, /^title: Sell-side quant reports$/m)
  assert.match(md, /^description: "A: b"$/m)
  assert.match(md, /2 files in all, grouped by folder:/)
  assert.match(md, /- \[华泰人工智能\]\(#华泰人工智能\) \(2\)/)
  assert.match(md, /## 华泰人工智能\n\n2 files · \[Open the folder on GitHub\]/)
  assert.match(x.notice((p) => `/en${p}`), /\(\/en\/about#collaboration-and-contact\)/)
  assert.match(LIBRARY_TEXT.zh.notice((p) => p), /\(\/about#合作与联系\)/)
})
