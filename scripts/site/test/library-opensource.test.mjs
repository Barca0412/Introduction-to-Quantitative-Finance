// 开源项目: the open-source list, part of the library (资料库) since 2026-12-18
// (data/library/opensource.yaml, ReportCatalog kind="opensource", /library/opensource).
// Until then it was the /resources/ page, which now redirects here. Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { opensourceCatalog } from '../../../docs/.vitepress/theme/library.data.js'
import siteMeta from '../../../docs/.vitepress/theme/siteMeta.data.js'
import { TEXT, renderCatalogPage } from '../gen_library.mjs'
import { writeSeoFiles } from '../seo.mjs'
import { anchor } from '../lib.mjs'

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('the open-source list keeps all 62 projects in 18 categories, in Chinese and English', () => {
  const os = opensourceCatalog()
  assert.equal(os.items.length, 62)
  assert.equal(os.categories.length, 18)
  const ids = new Set(os.categories.map((c) => c.id))
  assert.equal(ids.size, 18)
  assert.equal(new Set(os.items.map((it) => it.u)).size, 62, 'no project listed twice')
  for (const it of os.items) {
    assert.ok(ids.has(it.k), `${it.n}: category ${it.k}`)
    assert.match(it.u, /^https?:\/\//, it.n)
    assert.ok(it.n && it.ne && it.x && it.xe, `${it.n}: name and note in both languages`)
    assert.notEqual(it.x, it.xe, `${it.n}: the English note is not the Chinese one`)
  }
  for (const c of os.categories) {
    assert.ok(os.items.some((it) => it.k === c.id), `${c.zh} has projects`)
    assert.ok(c.en && c.en !== c.zh)
  }
  // Sections keep the old page's anchors: /resources/#回测框架与系统 lands on the same category.
  assert.equal(os.categories.find((c) => c.zh === '回测框架与系统').a, anchor('回测框架与系统'))
  // The two guides under the list, every line in both languages.
  assert.deepEqual(os.guides.map((g) => g.zh), ['推荐使用组合方案', '学习路径建议'])
  for (const g of os.guides) for (const p of g.parts) {
    assert.ok(p.items.length)
    for (const x of p.items) assert.ok(x.zh && x.en)
  }
  assert.match(os.updated.zh, /2025年11月27日/)
})

test('home page counts the projects from the same file', () => {
  const meta = siteMeta.load()
  assert.equal(meta.resources, 62)
  assert.equal(meta.categories, 18)
  assert.equal(Object.keys(meta.resourceCategoriesByLocale.en).length, 18)
  assert.ok('回测框架与系统' in meta.resourceCategories)
})

test('the library has a fifth part, 开源项目, at /library/opensource, in every language with page text', () => {
  for (const code of Object.keys(TEXT)) {
    assert.ok(TEXT[code].opensource?.title, `gen_library.mjs TEXT.${code}.opensource`)
    assert.match(renderCatalogPage(TEXT[code].opensource, 'opensource'), /<ReportCatalog kind="opensource" \/>/)
  }
  assert.equal(TEXT.zh.library, '资料库')
  const catalog = source('../../../docs/.vitepress/theme/components/library/ReportCatalog.vue')
  // Since step 2 (12-22) the catalog has no tab row; its title is the part's name from sections.mjs.
  assert.match(catalog, /opensource: 'secOpensource'/)
  assert.doesNotMatch(catalog, /rc-types/)
  // Since 2026-12-22 the header lists sections (sections.mjs): the reports under 研究, the
  // open-source list under 开源与数据, and no link to the old /resources/ page.
  const sections = source('../../../docs/.vitepress/theme/sections.mjs')
  assert.match(sections, /\['secReports', '\/library\/'\]/)
  assert.match(sections, /\['secOpensource', '\/library\/opensource'\]/)
  assert.doesNotMatch(sections, /navResources|'\/resources\/'/)
  assert.doesNotMatch(source('../../../docs/.vitepress/theme/components/SiteHeader.vue'), /navResources|'\/resources\/'/)
  assert.doesNotMatch(source('../../../docs/.vitepress/theme/components/TabBar.vue'), /navResources|'\/resources\/'/)
})

test('/resources/ and /en/resources/ redirect to the open-source part, keeping the anchor', () => {
  const root = mkdtempSync(join(tmpdir(), 'quant-opensource-'))
  try {
    writeSeoFiles(root, '/', 'https://quant.hfthnu.com')
    const zh = readFileSync(join(root, 'resources', 'index.html'), 'utf8')
    assert.ok(zh.includes('location.replace("/library/opensource" + location.search + location.hash)'))
    assert.ok(zh.includes('href="https://quant.hfthnu.com/library/opensource"'))
    const en = readFileSync(join(root, 'en', 'resources', 'index.html'), 'utf8')
    assert.ok(en.includes('location.replace("/en/library/opensource" + location.search + location.hash)'))
  } finally { rmSync(root, { recursive: true }) }
})
