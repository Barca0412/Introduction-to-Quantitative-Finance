// The site's own pages of journal papers (scripts/site/journal_pages.mjs, components/library/journalPaper.mjs).
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DETAIL_FILE, JOURNALS_FILE, journalIndex, journalPageContents, journalPaths, journalRoutes, loadJournals, tex } from '../journal_pages.mjs'
import { packTags, unpackTags } from '../../../docs/.vitepress/theme/components/library/mathTags.mjs'
import { abstractOf, authorLine, authorsOf, fileSize, filesOf, fullData, lineOf, journalSitePath, journalSlugOfPath, journalView, labelInEnglish, relatedPapers, richBlocks, studyOf } from '../../../docs/.vitepress/theme/components/library/journalPaper.mjs'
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

test('authors with the institutions the journal names: on the page and in its structured data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-orgs-'))
  const file = join(dir, 'site.json')
  writeFileSync(file, JSON.stringify({ sources: SOURCES, items: [{ ...ITEMS[1], ao: ['中央财经大学会计学院', ''] }, ITEMS[0]], tags: TAGS }))
  const library = join(dir, 'papers.json')
  writeFileSync(library, JSON.stringify({ papers: [] }))
  const [withOrgs, without] = journalRoutes('zh', file, library).map((r) => r.params.journalPaper)
  assert.deepEqual(withOrgs.people, [{ name: '张三', org: '中央财经大学会计学院' }, { name: '李四', org: '' }])
  assert.deepEqual(withOrgs.authors, ['张三', '李四'])
  assert.deepEqual(without.people, [], 'no institution known: the plain line of names')
})

test('the abstract on the page: translation then original in Chinese, the journal\'s own English for a Chinese paper', () => {
  const overseas = { ab: 'We study fraud.', abz: '本文研究欺诈。' }
  assert.deepEqual(abstractOf(overseas, 'zh'), [{ kind: 'translation', lang: 'zh', text: '本文研究欺诈。' }, { kind: 'original', lang: 'en', text: 'We study fraud.' }])
  assert.deepEqual(abstractOf(overseas, 'en'), [{ kind: 'original', lang: 'en', text: 'We study fraud.' }])
  assert.deepEqual(abstractOf({ ab: 'We study fraud.' }, 'zh'), [{ kind: 'original', lang: 'en', text: 'We study fraud.' }], 'not translated yet: the original alone')
  const domestic = { ab: '本文研究政府债券。', abe: 'We study government bonds.' }
  assert.deepEqual(abstractOf(domestic, 'zh'), [{ kind: 'original', lang: 'zh', text: '本文研究政府债券。' }])
  assert.deepEqual(abstractOf(domestic, 'en'), [{ kind: 'journal', lang: 'en', text: 'We study government bonds.' }])
  assert.deepEqual(abstractOf({ ab: '本文研究政府债券。' }, 'en'), [{ kind: 'original', lang: 'zh', text: '本文研究政府债券。' }])
  assert.equal(abstractOf({ sample_zh: '样本' }, 'zh'), null)
  assert.equal(abstractOf(undefined, 'zh'), null)

  const dir = mkdtempSync(join(tmpdir(), 'journal-abstract-'))
  const file = join(dir, 'site.json')
  writeFileSync(file, JSON.stringify({ sources: SOURCES, items: ITEMS, tags: TAGS }))
  writeFileSync(join(dir, 'detail.json'), JSON.stringify({ [ITEMS[0].p]: overseas }))
  const library = join(dir, 'papers.json')
  writeFileSync(library, JSON.stringify({ papers: [] }))
  const routes = journalRoutes('zh', file, library).map((r) => r.params.journalPaper)
  assert.equal(routes[0].abstract.length, 2)
  assert.equal(routes[1].abstract, null)
})

test('a sentence with symbols is typeset; sums of money are left as they are', () => {
  const tex = (source) => `<m>${source}</m>`
  for (const plain of ['Loans between $25,000 and $300,000 are kept', 'below $5), and prices ($10)–($20)', 'the $900 billion segment', '样本为 1,180 只债券', '']) assert.equal(lineOf(plain, tex), plain)
  assert.deepEqual(lineOf('最优规模 $g^*$ 随 $D$ 上升 <b>', tex), { html: '最优规模 <m>g^*</m> 随 <m>D</m> 上升 &lt;b&gt;' })
  assert.deepEqual(lineOf('Loans over $50 thousand with share $s_{kct}$ of $0.5$', tex), { html: 'Loans over $50 thousand with share <m>s_{kct}</m> of <m>0.5</m>' })
  assert.deepEqual(lineOf('$2 \\times 3$ cells', tex), { html: '<m>2 \\times 3</m> cells' })
  const data = { sample_zh: '若 $\\beta$ 为正', variables: [{ role: 'dependent', name_zh: '价格', symbol: '\\hat{P}_{kt}' }, { role: 'other', name_zh: '收益率', symbol: 'Tax_ratio_{it}' }, { role: 'other', name_zh: '规模', symbol: 'Size' }] }
  const shown = fullData(data, 'zh', tex)
  assert.deepEqual([shown.sample, ...shown.groups.flatMap((g) => g.items.map((i) => i.symbol))], [{ html: '若 <m>\\beta</m> 为正' }, { html: '<m>\\hat{P}_{\\mathit{kt}}</m>' }, { html: '<m>\\mathit{Tax\\_ratio}_{\\mathit{it}}</m>' }, 'Size'])
  assert.equal(fullData(data, 'zh', () => { throw new Error('no') }).groups[0].items[0].symbol, '\\hat{P}_{kt}')
})

test('what a paper studies, its theory and its methods: read from the full text, shown on its page only', () => {
  const study = {
    question_zh: '绿色债券是否降低经营风险', question_en: 'Do green bonds lower operating risk?', object_zh: '沪深 A 股上市公司', object_en: 'A-share listed firms',
    theories: [{ name_zh: '信号传递理论', name_en: 'Signalling theory', use_zh: '发行传递信号', use_en: 'Issuance is a signal', page: 3 }, { name_zh: '风险分担机制', name_en: 'Risk sharing', use_zh: '长期投资者分担风险', use_en: 'Long-term holders share risk', named: 'model' }],
    hypotheses: [{ label: 'H1', zh: '企业发行绿色债券能够降低其经营风险', en: 'Issuing green bonds lowers operating risk', page: 4 }],
    contributions_zh: ['拓展了绿色债券经济后果的研究'], contributions_en: ['Extends work on the consequences of green bonds'],
    methods: [
      { step: 'robustness', name_zh: '安慰剂检验', name_en: 'Placebo test', how_zh: '随机抽取 500 次', how_en: 'Random assignment, 500 draws' },
      { step: 'baseline', name_zh: '多期双重差分', name_en: 'staggered DID', how_zh: '控制公司和年份固定效应', how_en: 'Firm and year fixed effects' },
      { step: 'new-kind', name_zh: '文本分析', name_en: 'Text analysis', how_zh: '读年报', how_en: 'Reads annual reports' },
    ],
  }
  const zh = studyOf({ study }, 'zh')
  assert.deepEqual([zh.question, zh.object, zh.model], ['绿色债券是否降低经营风险', '沪深 A 股上市公司', []])
  assert.deepEqual(zh.theories, [{ name: '信号传递理论', use: [{ html: '发行传递信号' }], page: 3, coined: false }, { name: '风险分担机制', use: [{ html: '长期投资者分担风险' }], page: 0, coined: true }])
  assert.deepEqual(zh.hypotheses, [{ label: 'H1', text: '企业发行绿色债券能够降低其经营风险', page: 4 }])
  assert.deepEqual(zh.steps.map((g) => [g.step, g.items.map((m) => m.name)]), [['baseline', ['多期双重差分']], ['robustness', ['安慰剂检验']], ['other', ['文本分析']]], 'in the order an analysis runs, an unknown step last')
  const en = studyOf({ study }, 'en')
  assert.deepEqual([en.question, en.theories[1].coined, en.hypotheses[0].text, en.contributions[0]], ['Do green bonds lower operating risk?', false, 'Issuing green bonds lowers operating risk', 'Extends work on the consequences of green bonds'])
  const labelled = { study: { ...study, hypotheses: [{ label: '假设 1A', zh: '甲', en: 'A' }] } }
  assert.deepEqual([studyOf(labelled, 'zh').hypotheses[0].label, studyOf(labelled, 'en').hypotheses[0].label], ['假设 1A', 'Hypothesis 1A'], 'the label follows the language of the page')
  assert.deepEqual([en.steps[0].items[0].name, en.steps[0].items[0].how], ['Staggered DID', [{ html: 'Firm and year fixed effects' }]])
  assert.deepEqual([zh.version, zh.differs], [null, ''])
  // An overseas paper: which version was read, and the names as the paper writes them beside their translations.
  const foreign = { ...study, version: { kind: 'working', dated: 'October 2, 2024' }, differs_zh: '样本不同', differs_en: 'Another sample' }
  const overseas = studyOf({ study: foreign }, 'zh')
  assert.deepEqual([overseas.version, overseas.differs, overseas.theories[1].coined], [{ kind: 'working', dated: 'October 2, 2024', uncompared: false }, '样本不同', false])
  assert.equal(studyOf({ study: { ...study, version: { kind: 'working', uncompared: true } } }, 'zh').version.uncompared, true)
  const data = { sample_zh: '债券', sample_en: 'Bonds', variables: [{ role: 'dependent', name_zh: '经营风险', name_en: 'Operating risk', named: 'model' }, { role: 'other', name_zh: '净资产收益率', name_en: 'ROE', symbol: 'ROE' }], study: foreign }
  assert.deepEqual(fullData(data, 'zh').groups.map((g) => [g.items[0].original, g.items[0].coined]), [['Operating risk', false], [undefined, false]])
  assert.equal(fullData(data, 'en').groups[0].items[0].original, undefined)
  assert.equal(studyOf({ sample_zh: '样本' }, 'zh'), null)
  assert.equal(studyOf(undefined, 'zh'), null)

  const dir = mkdtempSync(join(tmpdir(), 'journal-study-'))
  const file = join(dir, 'site.json')
  writeFileSync(file, JSON.stringify({ sources: SOURCES, items: ITEMS.slice(0, 2), tags: TAGS }))
  writeFileSync(join(dir, 'detail.json'), JSON.stringify({ [ITEMS[1].p]: { study } }))
  const library = join(dir, 'papers.json')
  writeFileSync(library, JSON.stringify({ papers: [] }))
  const [plain, read] = journalRoutes('zh', file, library).map((r) => r.params.journalPaper)
  assert.equal(plain.study, null)
  assert.equal(read.study.steps.length, 3)
  assert.equal(journalPaths('zh', file, library).length, 2)
})

test('a text with paragraphs and equations: a block to a paragraph, an equation on a line of its own', () => {
  const typeset = (source, display) => `<${display ? 'eq' : 'sym'}>${source}</${display ? 'eq' : 'sym'}>`
  const text = '两地区的资本为 $K_i$ 和 $K_j$，<b>回报率</b>为：\n\n$$ R_j = \\alpha A_j K_j^{\\alpha-1} $$\n\n结果：资本流向地区 $j$。\n第二行'
  assert.deepEqual(richBlocks(text, typeset), [
    { html: '两地区的资本为 <sym>K_i</sym> 和 <sym>K_j</sym>，&lt;b&gt;回报率&lt;/b&gt;为：' },
    { math: '<eq>R_j = \\alpha A_j K_j^{\\alpha-1}</eq>' },
    { html: '结果：资本流向地区 <sym>j</sym>。<br>第二行' },
  ])
  // An equation written inside a paragraph still gets its own line.
  assert.deepEqual(richBlocks('模型为 $$ y = x $$ 其中 x 为规模', typeset).map((b) => Object.keys(b)[0]), ['html', 'math', 'html'])
  // LaTeX that cannot be typeset is shown as written, never dropped and never as raw HTML.
  const failing = () => { throw new Error('bad') }
  assert.deepEqual(richBlocks('系数 $\\bad{<x>}$ 显著', failing), [{ html: '系数 <code class="pp-tex">\\bad{&lt;x&gt;}</code> 显著' }])
  assert.deepEqual(richBlocks('没有公式', null), [{ html: '没有公式' }])
  assert.deepEqual(richBlocks('', typeset), [])
  // The real typesetter (KaTeX): the page carries HTML and MathML.
  assert.match(tex('K_i', false), /class="katex"/)
  assert.match(tex('Y = A K^{\\alpha}', true), /katex-display/)
  assert.throws(() => tex('\\notacommand{x}', false))
})

test('the journal papers data: every equation of a paper read in full can be typeset', { skip: !existsSync(DETAIL_FILE) }, () => {
  const detail = JSON.parse(readFileSync(DETAIL_FILE, 'utf8'))
  const failed = []
  for (const [slug, entry] of Object.entries(detail)) {
    if (!entry.study) continue
    const texts = [entry.study.model_zh, entry.study.model_en, ...(entry.study.theories || []).flatMap((t) => [t.use_zh, t.use_en]), ...entry.study.methods.flatMap((m) => [m.how_zh, m.how_en])]
    for (const text of texts) richBlocks(text, (source, display) => { try { return tex(source, display) } catch (error) { failed.push(`${slug}: ${source.slice(0, 60)}`); throw error } })
  }
  assert.deepEqual(failed, [])
})


test('a paper whose page the journal took down has no link and says where it was printed', () => {
  const sources = [{ id: 'mwm', name: '管理世界', name_en: 'Journal of Management World', group: 'domestic' }]
  const live = { p: 'mwm-11111111', d: '2026-12-04', s: 'mwm', t: '平台集团化与债务风险', u: 'http://www.mwm.net.cn/web/xq?leafId=226&docId=2', a: '甲某', z: '概括。', ci: [2026, 12, '57-72'] }
  const view = journalView(live, { sources, items: [live] }, 'zh')
  assert.equal(view.cite, '《管理世界》2026 年第 12 期，第 57–72 页')
  assert.equal(view.gone, false)
  assert.equal(journalView(live, { sources, items: [live] }, 'en').cite, 'Journal of Management World, 2026, No. 12, pp. 57–72')
  const gone = journalView({ ...live, u: '', ci: [2026, 12, '93-109, 134'] }, { sources, items: [live] }, 'zh')
  assert.deepEqual([gone.url, gone.gone, gone.cite], ['', true, '《管理世界》2026 年第 12 期，第 93–109, 134 页'])
  assert.equal(journalView({ ...live, ci: [2026, 12, '5'] }, { sources, items: [live] }, 'en').cite, 'Journal of Management World, 2026, No. 12, p. 5')
  const plain = journalView(ITEMS[0], { sources: SOURCES, items: ITEMS, tags: TAGS }, 'zh')
  assert.deepEqual([plain.cite, plain.gone], ['', false], 'the other journals are as before')
  assert.match(MESSAGES.zh['resources.jpGone']({ cite: view.cite }), /出处：《管理世界》2026 年第 12 期/)
})

test('the files a journal published with a paper: what they are, their size and a link to the copy on the main site', () => {
  const got = filesOf({ files: [
    { kind: 'replication', ext: 'zip', size: 98863104, path: 'sj/2026-12/21-replication.zip', entries: 12, has: ['data', 'code'] },
    { kind: 'appendix', ext: 'pdf', size: 260448, path: 'sj/2026-12/21-appendix.pdf' },
    { kind: 'replication', ext: 'rar', size: 5, path: 'sj/2026-05/172-replication.rar', broken: true },
  ] })
  assert.equal(got.heading, 'code')
  assert.deepEqual(got.items.map((f) => [f.ext, f.size, f.url]), [
    ['ZIP', '94 MB', 'https://quant.hfthnu.com/files/journals/sj/2026-12/21-replication.zip'],
    ['PDF', '254 KB', 'https://quant.hfthnu.com/files/journals/sj/2026-12/21-appendix.pdf'],
    ['RAR', '1 KB', ''],
  ])
  assert.equal(filesOf({ files: [{ kind: 'appendix', ext: 'pdf', size: 1, path: 'a.pdf' }] }).heading, 'appendix')
  assert.equal(filesOf({ files: [{ kind: 'supplement', ext: 'docx', size: 1, path: 'a.docx' }] }).heading, 'files', 'what is inside is not known: not called data or code')
  assert.equal(filesOf({ files: [{ kind: 'replication', ext: 'rar', size: 5, path: 'x.rar', broken: true }] }).heading, 'files')
  assert.equal(filesOf(undefined), null)
  assert.equal(fileSize(1.5 * 1024 ** 3), '1.5 GB')
})

test('a paper of which only the month is known, and whose link leads to the journal, says both', () => {
  const sources = [{ id: 'jqte', name: '数量经济技术经济研究', name_en: 'JQTE', group: 'domestic' }]
  const item = { p: 'jqte-11111111', d: '2025-03-05', dm: 1, s: 'jqte', t: '数字金融与风险', u: 'http://www.jqte.net', lk: 'home', a: '甲某', z: '概括。', ci: [2025, 3, '5-20'], fl: 2 }
  const view = journalView(item, { sources, items: [item] }, 'zh')
  assert.deepEqual([view.date, view.place, view.gone, view.hasFiles], ['2025-03', 'home', false, 2])
  assert.deepEqual([journalView({ ...item, u: '' }, { sources, items: [item] }, 'zh').place, journalView(ITEMS[0], { sources: SOURCES, items: ITEMS, tags: TAGS }, 'zh').place], ['', ''])
  for (const code of ['zh', 'en']) assert.match(MESSAGES[code]['resources.jpFind']({ cite: 'X' }), /X/)
})

test('a page carries its typeset equations packed, and gets back the very same HTML', () => {
  const html = `权重 ${tex('w_{i,t} = \\frac{\\hat{\\sigma}_i^2}{\\sum_{j=1}^{N} \\hat{\\sigma}_j^2}', true)} 其中 ${tex('\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', false)}`
  const packed = packTags(html)
  assert.equal(unpackTags(packed), html)
  assert.ok(packed.length < html.length / 3, `${packed.length} of ${html.length}`)
  assert.equal(unpackTags(packTags('私用字符 \uf101 <b>x</b>')), '私用字符 &#xf101; <b>x</b>')
  // Every paper there is, when the data has been restored.
  const texts = (study) => [study.model, ...study.theories.map((t) => t.use), ...study.steps.flatMap((g) => g.items.map((m) => m.how))].flat().map((b) => b.math || b.html)
  const plain = existsSync(DETAIL_FILE) ? journalRoutes('zh') : []
  const paths = plain.length ? journalPaths('zh') : []
  plain.forEach(({ params }, i) => { if (params.journalPaper.study) assert.deepEqual(texts(paths[i].params.journalPaper.study).map(unpackTags), texts(params.journalPaper.study)) })
})

test('labels of hypotheses in English', () => {
  const same = { 'H1': 'H1', '假设1': 'Hypothesis 1', '假说 H1a': 'Hypothesis H1a', '假说 3.1': 'Hypothesis 3.1', '假设 2(a)': 'Hypothesis 2(a)', '研究假说 2': 'Hypothesis 2', '假说二': 'Hypothesis 2', '假说': 'Hypothesis',
    '命题 2a': 'Proposition 2a', '命题': 'Proposition', '推论 1': 'Corollary 1', '实证假说 1': 'Empirical Hypothesis 1', '基准假设': 'Baseline Hypothesis', '核心研究假说': 'Core Hypothesis',
    '假说 2a（信号渠道）': 'Hypothesis 2a (Signaling Channel)', '机制假设 1(促进信息获取)': 'Mechanism Hypothesis 1 (Easier Access to Information)', 'H1(主假说)': 'H1 (Main Hypothesis)' }
  for (const [label, english] of Object.entries(same)) assert.equal(labelInEnglish(label), english)
  assert.deepEqual([labelInEnglish('假设 4（没见过的说明）'), labelInEnglish('猜想 2')], ['Hypothesis 4', 'Hypothesis 2'], 'Chinese it does not know is left out')
})

test('the English page of a Chinese paper has its authors and their institutions in English, never in Chinese', () => {
  const line = '浙江工商大学会计学院'
  const item = { p: 'jryj-36141734', d: '2025-09-25', s: 'jryj', t: '题目', te: 'Title', u: 'https://x/1', a: '曾爱民, 欧阳芳芳, 魏志华, 曾慧宇 等',
    al: ['曾爱民', '欧阳芳芳', '魏志华', '曾慧宇', '无此名'], ae: ['Aimin Zeng', 'Fangfang Ouyang', 'Zhihua Wei', 'Huiyu Zeng', ''], ao: [line, line, '厦门大学经济学院', '', '没有对照的单位'], z: '概括', e: 'Summary' }
  const data = { sources: SOURCES, items: [item], tags: null, orgs: { [line]: 'School of Accounting, Zhejiang Gongshang University', 厦门大学经济学院: 'School of Economics, Xiamen University' } }
  const en = journalView(item, data, 'en')
  assert.deepEqual(en.people.slice(0, 4), [{ name: 'Aimin Zeng', org: 'School of Accounting, Zhejiang Gongshang University' }, { name: 'Fangfang Ouyang', org: 'School of Accounting, Zhejiang Gongshang University' },
    { name: 'Zhihua Wei', org: 'School of Economics, Xiamen University' }, { name: 'Huiyu Zeng', org: '' }])
  assert.deepEqual(en.people[4], { name: '无此名', org: '' }, 'a name that cannot be spelled stays as printed; an unknown institution is left out')
  const zh = journalView(item, data, 'zh')
  assert.deepEqual(zh.people[0], { name: '曾爱民', org: line })
  assert.deepEqual(authorLine(item, 'en'), { names: ['Aimin Zeng', 'Fangfang Ouyang', 'Zhihua Wei', 'Huiyu Zeng'], more: ' et al.' })
  assert.deepEqual(authorLine(item, 'zh'), { names: ['曾爱民', '欧阳芳芳', '魏志华', '曾慧宇'], more: ' 等' })
  assert.deepEqual(authorLine(ITEMS[0], 'en').more, ' et al.')
})

test('the journal papers data: no author or institution is in Chinese on an English page', { skip: !existsSync(JOURNALS_FILE) || !JSON.parse(readFileSync(JOURNALS_FILE, 'utf8')).orgs }, () => {
  const data = loadJournals()
  // A new paper may have a character the tables lack (site_data.py warns of it): that alone must not stop a deployment.
  const left = data.items.flatMap((item) => { const v = journalView(item, data, 'en'); return v.people.some((p) => /[㐀-鿿]/.test(p.org)) || v.authors.some((s, i) => !s || (/[㐀-鿿]/.test(s) && item.ae?.[i] !== '')) ? [item.p] : [] })
  assert.deepEqual(left, [])
})
