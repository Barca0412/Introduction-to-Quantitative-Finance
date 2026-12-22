// The site's own pages of journal papers (scripts/site/journal_pages.mjs, components/library/journalPaper.mjs).
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JOURNALS_FILE, journalIndex, journalPageContents, journalRoutes, loadJournals } from '../journal_pages.mjs'
import { authorsOf, fullData, journalSitePath, journalSlugOfPath, journalView, relatedPapers } from '../../../docs/.vitepress/theme/components/library/journalPaper.mjs'
import { MESSAGES } from '../../../docs/.vitepress/theme/i18n/messages/index.mjs'

const SOURCES = [{ id: 'jf', name: 'Journal of Finance', name_en: 'Journal of Finance', group: 'overseas', count: 3 }, { id: 'jryj', name: '金融研究', name_en: 'Journal of Financial Research', group: 'domestic', count: 2 }]
const TAGS = {
  version: 't2', tagged: 3,
  f: [{ id: 'asset-pricing', zh: '资产定价', en: 'Asset Pricing', n: 2, g: 'finance' }, { id: 'credit-banking', zh: '银行与信贷', en: 'Banking & Credit', n: 2, g: 'finance' }],
  m: [{ id: 'did', zh: '双重差分', en: 'Difference-in-Differences', n: 2 }, { id: 'theory', zh: '理论模型', en: 'Theory', n: 1 }],
  dt: [{ id: 'bank-loan', zh: '银行贷款', en: 'Bank Loans', n: 2 }, { id: 'unstated', zh: '未说明', en: 'Not Stated', n: 1 }],
  r: [{ id: 'cn', zh: '中国', en: 'China', n: 1 }, { id: 'none', zh: '不涉及', en: 'None', n: 1 }],
}
const ITEMS = [
  { p: 'jf-banks-and-climate-aaaaaa', d: '2026-12-01', s: 'jf', t: 'Banks and Climate', tz: '银行与气候', u: 'https://doi.org/10.1111/JOFI.1', a: 'ANN LEE, BO WU, C D, E F 等', al: ['ANN LEE', 'BO WU', 'C D', 'E F', 'G H'], z: '中文概括。', e: 'English summary.', ai: 1,
    f: ['credit-banking'], m: ['did'], dt: ['bank-loan'], r: ['cn'], th: '信贷配给理论', the: 'Credit rationing', ds: ['DealScan'], nd: 1, dz: '美国银团贷款（DealScan），2005—2019 年', de: 'US syndicated loans from DealScan, 2005–2019' },
  { p: 'jryj-0d07742b', d: '2026-11-20', s: 'jryj', t: '银行信贷与企业创新', te: 'Bank Credit and Firm Innovation', u: 'https://www.jryj.org.cn/CN/Y2026/V1/I1/1', a: '张三, 李四', z: '中文概括二。', e: '',
    f: ['credit-banking', 'asset-pricing'], m: ['did'], dt: ['bank-loan'], r: ['cn'] },
  { p: 'jf-a-theory-of-prices-bbbbbb', d: '2026-10-05', s: 'jf', t: 'A Theory of Prices', tz: '价格理论', u: 'https://doi.org/10.1111/jofi.2', a: 'Q R', z: '中文概括三。', e: 'Summary three.',
    f: ['asset-pricing'], m: ['theory'], dt: ['unstated'], r: ['none'], dz: '美国股票月度收益', de: 'Monthly US stock returns' },
  { p: 'jf-not-tagged-yet-cccccc', d: '2026-09-01', s: 'jf', t: 'Not Tagged Yet', tz: '还没打标签', u: 'https://doi.org/10.1111/jofi.3', a: 'S T', z: '中文概括四。', e: 'Summary four.' },
  // Data written before papers had pages: no `p`, so no page.
  { d: '2026-08-01', s: 'jryj', t: '旧数据', u: 'https://www.jryj.org.cn/x', a: '王五', z: '', e: '' },
]
function fixture(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'journal-pages-'))
  const file = join(dir, 'site.json')
  writeFileSync(file, JSON.stringify({ generated: '2026-12-21', sources: SOURCES, items: ITEMS, tags: TAGS, ...extra }))
  const library = join(dir, 'papers.json')
  writeFileSync(library, JSON.stringify({ papers: [{ s: 'jf-2026-banks-and-climate', doi: '10.1111/jofi.1' }, { s: 'no-doi' }] }))
  return { file, library }
}

test('a journal paper page has an address in each language that reads back to its slug', () => {
  assert.equal(journalSitePath('jf-x-aaaaaa'), '/library/paper/jf-x-aaaaaa/')
  assert.equal(journalSitePath('jf-x-aaaaaa', 'en'), '/en/library/paper/jf-x-aaaaaa/')
  assert.equal(journalSlugOfPath('/library/paper/jf-x-aaaaaa/'), 'jf-x-aaaaaa')
  assert.equal(journalSlugOfPath('library/paper/jryj-0d07742b/index.md'), 'jryj-0d07742b')
  assert.equal(journalSlugOfPath('/library/papers'), '')
  assert.equal(journalSlugOfPath('/paper/jf-x-aaaaaa/'), '', 'not the research map’s pages')
  assert.equal(journalSlugOfPath('/library/paper/[id]/'), '')
})

test('one page per paper with a slug, in both languages; a language without a summary is not indexed', () => {
  const { file, library } = fixture()
  const zh = journalRoutes('zh', file, library)
  const en = journalRoutes('en', file, library)
  assert.deepEqual(zh.map((r) => r.params.id), ITEMS.filter((it) => it.p).map((it) => it.p))
  assert.deepEqual(en.map((r) => r.params.id), zh.map((r) => r.params.id))
  const index = journalIndex(file)
  assert.deepEqual(index.get('jf-banks-and-climate-aaaaaa').languages, ['zh', 'en'])
  assert.deepEqual(index.get('jryj-0d07742b').languages, ['zh'], 'no English sentence: the English page is noindex')
  assert.equal(index.size, 4)
  const pages = journalPageContents(['zh', 'en'], file)
  assert.ok(pages.has('/library/paper/jryj-0d07742b/') && pages.has('/en/library/paper/jryj-0d07742b/'))
  assert.equal(pages.size, 8)
  assert.ok(!('related' in pages.get('/library/paper/jryj-0d07742b/').paper), 'another paper arriving does not change this page’s date')
})

test('a page shows the paper in its language: titles, all authors as names, tags by name, the description', () => {
  const { file, library } = fixture()
  const [first, second] = journalRoutes('zh', file, library).map((r) => r.params)
  const paper = first.journalPaper
  assert.equal(paper.title, '银行与气候')
  assert.equal(paper.original, 'Banks and Climate')
  assert.deepEqual(paper.authors, ['Ann Lee', 'Bo Wu', 'C D', 'E F', 'G H'], 'all five, not the four of the list; capitals written as names')
  assert.equal(paper.doi, '10.1111/JOFI.1')
  assert.equal(paper.atlasPath, '/paper/jf-2026-banks-and-climate/', 'the same DOI has a page in the research map')
  assert.deepEqual(paper.facets.map((f) => [f.param, f.values.map((v) => v.name)]), [['field', ['银行与信贷']], ['method', ['双重差分']], ['data', ['银行贷款']], ['region', ['中国']]])
  assert.equal(paper.facets[2].note, '美国银团贷款（DealScan），2005—2019 年', 'which sample, period and source, on the data row')
  assert.deepEqual(paper.facets.map((f) => f.note).filter(Boolean).length, 1)
  assert.equal(paper.theory, '信贷配给理论')
  assert.deepEqual(paper.datasets, ['DealScan'])
  assert.ok(paper.newData && paper.ai)
  assert.equal(first.description, '中文概括。')
  assert.equal(second.journalPaper.title, '银行信贷与企业创新')
  assert.equal(second.journalPaper.original, '')
  assert.equal(second.journalPaper.doi, '')
  assert.equal(second.journalPaper.atlasPath, '')

  const en = journalRoutes('en', file, library).map((r) => r.params)
  assert.equal(en[0].journalPaper.title, 'Banks and Climate')
  assert.equal(en[0].journalPaper.original, '')
  assert.equal(en[0].journalPaper.theory, 'Credit rationing')
  assert.equal(en[0].journalPaper.facets[2].note, 'US syndicated loans from DealScan, 2005–2019')
  assert.equal(en[0].journalPaper.atlasPath, '/en/paper/jf-2026-banks-and-climate/')
  assert.equal(en[1].journalPaper.title, 'Bank Credit and Firm Innovation')
  assert.equal(en[1].journalPaper.original, '银行信贷与企业创新')
  assert.equal(en[1].journalPaper.journal, 'Journal of Financial Research')
  assert.match(en[1].description, /Bank Credit and Firm Innovation, published in Journal of Financial Research/, 'no English summary: a plain description')
  // "Not stated" and "none" say nothing: they are not shown as tags.
  // The data row stays when its only id is "not stated" but the abstract described the data.
  assert.deepEqual(en[2].journalPaper.facets.map((f) => [f.param, f.values.length, f.note]), [['field', 1, ''], ['method', 1, ''], ['data', 0, 'Monthly US stock returns']])
  // A paper without tags has a page all the same, with no tags and no related papers.
  assert.equal(en[3].journalPaper.tagged, false)
  assert.deepEqual([en[3].journalPaper.facets, en[3].journalPaper.related], [[], []])
})

test('related papers share a field, never include the paper itself, closest first', () => {
  const [bank, both, theory, untagged] = ITEMS
  assert.deepEqual(relatedPapers(bank, ITEMS).map((it) => it.p), ['jryj-0d07742b'])
  assert.deepEqual(relatedPapers(both, ITEMS).map((it) => it.p), ['jf-banks-and-climate-aaaaaa', 'jf-a-theory-of-prices-bbbbbb'], 'same method and data before a shared field alone')
  assert.deepEqual(relatedPapers(theory, ITEMS).map((it) => it.p), ['jryj-0d07742b'])
  assert.deepEqual(relatedPapers(untagged, ITEMS), [])
  assert.equal(relatedPapers(both, ITEMS, 1).length, 1)
  const view = journalView(both, { sources: SOURCES, items: ITEMS, tags: TAGS }, 'zh')
  assert.deepEqual(view.related[0], { slug: 'jf-banks-and-climate-aaaaaa', title: '银行与气候', journal: 'Journal of Finance', date: '2026-12-01' })
  assert.deepEqual(authorsOf({ a: '张三, 李四 等' }), ['张三', '李四'])
})

test('without the data file, or before any paper is tagged, the site builds without these pages or tags', () => {
  const missing = join(tmpdir(), 'no-such-journals-file.json')
  assert.deepEqual(journalRoutes('zh', missing), [])
  assert.equal(journalIndex(missing).size, 0)
  const { file, library } = fixture({ tags: { version: 't2', tagged: 0, f: [], m: [], dt: [], r: [] } })
  assert.equal(loadJournals(file).tags, null)
  assert.equal(journalRoutes('zh', file, library)[0].params.journalPaper.tagged, false)
})

test('every message of the journal paper page and panel exists in both languages', () => {
  const keys = (code) => Object.keys(MESSAGES[code]).filter((k) => k.startsWith('resources.jp')).sort()
  assert.ok(keys('zh').length >= 20)
  assert.deepEqual(keys('zh'), keys('en'))
})

test('the journal papers data: every paper has a slug of its own', { skip: !existsSync(JOURNALS_FILE) }, () => {
  const { items } = loadJournals()
  assert.equal(new Set(items.map((it) => it.p)).size, items.length)
  for (const it of items) assert.match(it.p, /^[a-z0-9]+(-[a-z0-9]+)+$/, it.p)
})

test('a paper whose data was read from its full text: a short part in the panel, everything on its page', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-detail-'))
  const file = join(dir, 'site.json')
  const df = { s: '沪深 A 股上市公司，共 9487 个观测值', se: 'A-share listed firms, 9487 observations', t: '2015—2021年', te: '2015–2021', src: ['CSMAR', 'CNRDS'], n: [3, 2] }
  const read = { ...ITEMS[1], df, dz: '摘要里的一句', de: 'One line from the abstract' }
  writeFileSync(file, JSON.stringify({ sources: SOURCES, items: [ITEMS[0], read], tags: TAGS }))
  writeFileSync(join(dir, 'detail.json'), JSON.stringify({ [read.p]: {
    sample_zh: df.s, sample_en: df.se, period_zh: df.t, period_en: df.te, filters_zh: ['剔除金融业'], filters_en: ['Exclude financial firms'],
    variables: [
      { role: 'mechanism', name_zh: '环境违规次数', name_en: 'Environmental violations', symbol: 'Violation', page: 3 },
      { role: 'dependent', name_zh: '经营风险', name_en: 'Operating risk', symbol: 'Risk1', measure_zh: '息税前利润/总资产的滚动标准差', measure_en: 'Rolling standard deviation of EBIT over assets', page: 2 },
      { role: 'explanatory', name_zh: '绿色债券发行', name_en: 'Green bond issuance', named: 'model', measure_zh: '发行当年及以后取 1' },
    ],
    controls: [{ name_zh: '企业规模', name_en: 'Firm size', symbol: 'Size' }, { name_zh: '资产负债率', name_en: 'Leverage', symbol: 'Lev' }],
    sources: [{ name: 'CSMAR', provides_zh: '财务数据', provides_en: 'Financial data', page: 2 }, { name: 'CNRDS' }],
  } }))
  const library = join(dir, 'papers.json')
  writeFileSync(library, JSON.stringify({ papers: [] }))

  const [plain, zh] = journalRoutes('zh', file, library).map((r) => r.params.journalPaper)
  assert.equal(plain.data, null)
  assert.equal(plain.brief, null)
  assert.deepEqual(zh.brief, { sample: df.s, period: '2015—2021年', sources: ['CSMAR', 'CNRDS'], variables: 3, controls: 2 })
  assert.equal(zh.facets.find((f) => f.key === 'dt').note, '', 'the line written from the abstract gives way to the data read from the paper')
  assert.deepEqual(zh.data.groups.map((g) => [g.role, g.items.map((v) => v.name)]), [['dependent', ['经营风险']], ['explanatory', ['绿色债券发行']], ['mechanism', ['环境违规次数']]], 'by the part they play, in a fixed order')
  assert.deepEqual(zh.data.groups[0].items[0], { name: '经营风险', symbol: 'Risk1', measure: '息税前利润/总资产的滚动标准差', page: 2, coined: false })
  assert.equal(zh.data.groups[1].items[0].coined, true, 'a Chinese name the paper does not use is marked')
  assert.equal(zh.data.groups[2].items[0].measure, '', 'no measure in the paper: said so on the page, not made up')
  assert.deepEqual(zh.data.controls.map((v) => `${v.name} ${v.symbol}`), ['企业规模 Size', '资产负债率 Lev'])
  assert.deepEqual(zh.data.sources, [{ name: 'CSMAR', provides: '财务数据', page: 2 }, { name: 'CNRDS', provides: '', page: 0 }])
  assert.deepEqual(zh.data.filters, ['剔除金融业'])

  const en = journalRoutes('en', file, library)[1].params.journalPaper
  assert.equal(en.brief.sample, df.se)
  assert.equal(en.data.groups[0].items[0].measure, 'Rolling standard deviation of EBIT over assets')
  assert.deepEqual([en.data.groups[1].items[0].measure, en.data.groups[1].items[0].coined], ['', false], 'no English measure: left out, never the Chinese one on the English page')
  assert.deepEqual(en.data.filters, ['Exclude financial firms'])
  assert.equal(fullData(null), null)
  // The page's "last changed" date follows this data too.
  assert.ok(journalPageContents(['zh'], file).get(`/library/paper/${read.p}/`).paper.data.sample)
})
