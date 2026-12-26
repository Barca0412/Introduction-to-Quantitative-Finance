import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { siteBase, siteOrigin, redirectPage, writeSeoFiles, robotsText, llmsText, LLMS_SECTIONS } from '../seo.mjs'
import { METHOD_ROUTES, LEGACY_ROUTES } from '../routes.mjs'
import { TEXT as LIBRARY_TEXT, renderCatalogPage, renderMovedPage } from '../gen_library.mjs'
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
  // Method notes stay under resources/; the open-source list (and the old wiki and guide home pages) moved into the library.
  assert.ok(Object.values(LEGACY_ROUTES).every(path => path.startsWith('resources/method-') || /^(en\/)?library\/opensource$/.test(path)))
  assert.equal(LEGACY_ROUTES['resources/'], 'library/opensource')
  assert.equal(LEGACY_ROUTES['en/resources/'], 'en/library/opensource')
  const root = mkdtempSync(join(tmpdir(), 'quant-seo-'))
  try {
    writeSeoFiles(root, '/mirror/', 'https://quant.hfthnu.com')
    assert.match(readFileSync(join(root, 'wiki/factors/index.html'), 'utf8'), /\/mirror\/resources\/method-factors/)
    assert.match(readFileSync(join(root, 'robots.txt'), 'utf8'), /https:\/\/quant.hfthnu.com\/sitemap.xml/)
    assert.doesNotMatch(readFileSync(join(root, 'llms.txt'), 'utf8'), /项目式|免费数据|barca0412.github.io/)
  } finally { rmSync(root, { recursive: true }) }
})
test('robots.txt keeps crawlers off the one-item library pages only, in every language', () => {
  const lines = robotsText('https://quant.hfthnu.com').split('\n')
  const blocked = lines.filter((l) => l.startsWith('Disallow: ')).map((l) => l.slice(10))
  assert.deepEqual(blocked, ['/files/',
    '/library/read', '/library/code', '/library/session', '/en/library/read', '/en/library/code', '/en/library/session'])
  const open = ['/', '/library/', '/library/reports', '/library/conferences', '/en/library/overseas', '/arxiv/paper/2611.00001/',
    '/arxiv/archive/2026-11/', '/en/arxiv/faq', '/weekly/', '/llms.txt', '/arxiv-data/manifest.json', '/library-data/reports.json', '/data/v1/', '/agent/']
  for (const path of open) assert.ok(!blocked.some((b) => path.startsWith(b)), `${path} stays open`)
  assert.ok(lines.includes('Sitemap: https://quant.hfthnu.com/sitemap.xml'))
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
    assert.match(llms, /- \[首页\]\(https:\/\/quant.hfthnu.com\/\): /)
    assert.match(llms, /## English version/)
    for (const path of ['en/', 'en/tutorials/', 'en/library/', 'en/library/opensource', 'en/arxiv/', 'en/arxiv/papers', 'en/contact', 'en/about']) {
      assert.ok(llms.includes(`(https://quant.hfthnu.com/${path}): `), `llms.txt lists /${path} with a description`)
    }
    assert.ok(llms.includes('(https://quant.hfthnu.com/arxiv-data/manifest.json)'), 'the data manifest is listed')
    assert.ok(llms.indexOf('## English version') < llms.indexOf('## 引用'))
    // Legacy redirects are for old Chinese URLs only.
    assert.match(readFileSync(join(root, 'guide/index.html'), 'utf8'), /lang="zh-CN"/)
    assert.ok(!existsSync(join(root, 'en', 'guide')))
  } finally { rmSync(root, { recursive: true }) }
})
test('llms.txt opens with FinPaperRadar in one sentence, with the manifest numbers', () => {
  const facts = { papers: 471, latest: '2026-11-27', built: '2026-11-30', english: 300 }
  const llms = llmsText('https://quant.hfthnu.com', { facts, hfDataset: 'org/data' })
  const quote = llms.split('\n').filter((line) => line.startsWith('> '))
  // The summary (the blockquote under the title) is the radar: what, how often, how many.
  assert.match(quote[0], /^> FinPaperRadar is a free, daily-updated index of AI-in-finance research papers .*: 471 papers as of 2026-11-30, each with a structured summary in Chinese \(English for 300 so far\)\.$/)
  assert.match(quote[1], /^> FinPaperRadar（AI × 金融论文雷达）每天更新.*截至 2026-11-30 共 471 篇，每篇附中文（已有 300 篇附英文）结构化总结。$/)
  assert.equal(quote.length, 2)
  assert.ok(llms.indexOf('> FinPaperRadar is') < llms.indexOf('The site also covers'))
  assert.match(llmsText('https://quant.hfthnu.com', { facts: { ...facts, english: 471 } }), /each with a structured summary in English and Chinese\./)
  assert.ok(llms.includes('(https://huggingface.co/datasets/org/data)'))
  assert.doesNotMatch(llmsText('https://quant.hfthnu.com'), /截至|as of|huggingface/)
})
test('every non-root language has an llms.txt section and library page text', () => {
  for (const locale of LOCALES) {
    if (locale.prefix) assert.ok(LLMS_SECTIONS[locale.code], `LLMS_SECTIONS.${locale.code}`)
    assert.ok(LIBRARY_TEXT[locale.code], `gen_library.mjs TEXT.${locale.code}`)
  }
})
test('library pages: one ReportCatalog per part, and the old report index sends readers on', () => {
  const papers = renderCatalogPage(LIBRARY_TEXT.en.papers, 'papers')
  assert.match(papers, /^title: Finance & economics journals$/m)
  assert.match(renderCatalogPage(LIBRARY_TEXT.zh.scholars, 'scholars'), /<ReportCatalog kind="scholars" \/>/)
  assert.match(papers, /^seoTitle: /m)
  assert.match(papers, /<ReportCatalog kind="papers" \/>/)
  assert.match(renderCatalogPage({ title: 'T', description: 'A: b' }), /^description: "A: b"$/m)
  assert.match(renderCatalogPage({ title: 'T', description: 'D' }), /^<ReportCatalog \/>$/m)
  for (const x of Object.values(LIBRARY_TEXT)) {
    const moved = renderMovedPage(x)
    assert.match(moved, /http-equiv: refresh/)
    assert.ok(moved.includes("location.replace('./' + location.search + location.hash)"))
    assert.ok(moved.includes(`<a href="./">${x.library}</a>`))
  }
})

test('library group names: English with the folder name kept, copy markers dropped from file names', async () => {
  const { groupName, cleanFileTitle } = await import('../../../docs/.vitepress/theme/libraryNames.mjs')
  assert.deepEqual(groupName('海通报告', 'en'), { name: 'Haitong Securities: stock-selection factor series', original: '海通报告' })
  assert.deepEqual(groupName('投资者情绪相关论文 / Top Journals / 金融研究', 'en'),
    { name: 'Investor sentiment papers / Leading Chinese journals / Journal of Financial Research', original: '投资者情绪相关论文 / Top Journals / 金融研究' })
  assert.deepEqual(groupName('Related', 'en'), { name: 'Related', original: '' })
  assert.deepEqual(groupName('海通报告', 'zh'), { name: '海通报告', original: '' })
  assert.equal(cleanFileTitle('2_选股因子研究系列（二）：因子模型的尾部相关性研究-海通证券 - 副本'), '2_选股因子研究系列（二）：因子模型的尾部相关性研究-海通证券')
  assert.equal(cleanFileTitle('report (1)'), 'report')
})
