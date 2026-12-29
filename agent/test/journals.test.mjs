// The journal papers: built from the site's own files without the abstracts, searched by the parts
// the site has structured, and read one part at a time.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync } from 'node:fs'
import { writeSnapshot } from '../../scripts/site/public_data.mjs'
import { journalDataset } from '../../scripts/site/public_sections.mjs'
import { query } from '../queries.mjs'
import { createStore } from '../store.mjs'
import { datasets, EXTRAS, stamp } from './fixture.mjs'

const ABSTRACT = 'THE ABSTRACT AS THE JOURNAL PRINTED IT'
const site = {
  generated: stamp,
  sources: [{ id: 'cie', name: '中国工业经济', name_en: 'China Industrial Economics' }, { id: 'jf', name: 'Journal of Finance', name_en: 'Journal of Finance' }],
  tags: {
    tagged: 2,
    f: [{ id: 'firms-innovation', zh: '产业、企业与创新', en: 'Industry, Firms & Innovation' }, { id: 'asset-pricing', zh: '资产定价', en: 'Asset Pricing' }],
    m: [{ id: 'did', zh: '双重差分与准自然实验', en: 'Difference-in-Differences' }, { id: 'iv', zh: '工具变量', en: 'Instrumental Variables' }],
    dt: [{ id: 'firm-micro', zh: '企业微观数据', en: 'Firm Microdata' }, { id: 'stock-market', zh: '股票市场', en: 'Stock Market' }],
    r: [{ id: 'cn', zh: '中国', en: 'China' }, { id: 'us', zh: '美国', en: 'United States' }],
  },
  items: [
    { p: 'cie-1', s: 'cie', t: '数字化转型与企业生产率', te: 'Digital Transformation and Firm Productivity', d: '2026-11-20', a: '张三, 李四', u: 'https://example.org/cie-1',
      z: '用工业企业数据和多时点双重差分，发现数字化转型提高了全要素生产率。', e: 'Digital transformation raises TFP.',
      f: ['firms-innovation'], m: ['did'], dt: ['firm-micro'], r: ['cn'], dz: '中国工业企业数据库 1998—2013 年', de: 'Annual Survey of Industrial Firms, 1998-2013' },
    { p: 'jf-1', s: 'jf', t: 'Momentum and Attention', d: '2026-12-01', a: 'Jane Doe', u: 'https://doi.org/10.1111/jofi.1',
      z: '有限注意导致动量。', e: 'Limited attention drives momentum.',
      f: ['asset-pricing'], m: ['iv'], dt: ['stock-market'], r: ['us'], dz: 'CRSP 月度收益', de: 'CRSP monthly returns', th: '有限注意', the: 'Limited attention' },
    { p: 'jf-2', s: 'jf', t: 'An Untagged Paper', d: '2026-12-05', a: 'John Roe', u: 'https://example.org/jf-2', z: '还没打标签。', e: 'Not tagged yet.' },
    // No page of its own: not on the site, so not in the dataset.
    { s: 'jf', t: 'Without a page', d: '2026-12-06', a: 'Nobody', u: 'https://example.org/none' },
  ],
}
const detail = {
  'cie-1': {
    ab: ABSTRACT, abz: ABSTRACT, abe: ABSTRACT,
    sample_zh: '2000—2013 年规模以上工业企业', sample_en: 'Industrial firms above a size threshold, 2000-2013',
    period_zh: '2000—2013 年', period_en: '2000-2013', filters_zh: ['剔除金融业'], filters_en: ['Drop financial firms'],
    variables: [{ role: 'dependent', name_zh: '全要素生产率', name_en: 'Total factor productivity', symbol: 'TFP', measure_zh: 'LP 法估计', measure_en: 'Levinsohn-Petrin, with the capital constraint of the model', page: 8 }],
    controls: [{ name_zh: '企业规模', name_en: 'Firm size', measure_zh: '总资产取对数', measure_en: 'Log total assets', page: 9 },
      { name_zh: '融资成本', name_en: 'Financing cost', measure_zh: '利息支出除以负债', measure_en: 'Interest over debt', page: 9 }],
    sources: [{ name: '中国工业企业数据库', provides_zh: '企业财务数据', provides_en: 'Firm financials', page: 7 }],
    study: {
      question_zh: '数字化转型是否提高生产率？', question_en: 'Does digital transformation raise productivity?',
      theories: [{ name_zh: '信息不对称', name_en: 'Information asymmetry', use_zh: '解释机制', use_en: 'The mechanism', page: 4 }],
      model_zh: '双向固定效应', model_en: 'Two-way fixed effects',
      hypotheses: [{ label: 'H1', zh: '数字化转型提高生产率', en: 'Digital transformation raises productivity', page: 5 }],
      contributions_zh: ['提供新证据'], contributions_en: ['New evidence'],
      methods: [
        { step: 'baseline', name_zh: '多时点双重差分', name_en: 'Staggered difference-in-differences', how_zh: '以试点城市为处理组', how_en: 'Pilot cities are treated' },
        { step: 'robustness', name_zh: '倾向得分匹配', name_en: 'Propensity score matching', how_zh: '匹配后重估', how_en: 'Re-estimated after matching' },
      ],
    },
  },
  'jf-1': { ab: ABSTRACT },
}

function store() {
  const dir = mkdtempSync(join(tmpdir(), 'radar-journals-'))
  writeSnapshot(dir, { ...datasets(), journal_papers: journalDataset(site, detail, 'https://example.org') }, EXTRAS)
  return createStore({ dir, fetchFile: () => assert.fail('network access') })
}

test('journal papers keep our summaries and structured fields, never the abstracts', () => {
  const data = journalDataset(site, detail, 'https://example.org')
  assert.deepEqual(data.records.map(r => r.id), ['journal:cie-1', 'journal:jf-1', 'journal:jf-2'])
  assert.ok(!JSON.stringify(data).includes(ABSTRACT))
  const [cie, jf, untagged] = data.records
  assert.equal(cie.site_url, 'https://example.org/library/paper/cie-1/')
  assert.deepEqual(cie.tags.method, [{ id: 'did', zh: '双重差分与准自然实验', en: 'Difference-in-Differences' }])
  assert.equal(cie.full_text.methods[0].step, 'baseline')
  assert.equal(jf.full_text, null, 'an abstract alone is not a full text read')
  assert.equal(jf.doi, '10.1111/jofi.1')
  assert.equal(untagged.tags, null)
})

test('a structured search looks only where the site has that part, and says how many papers that is', async () => {
  const get = store()
  const found = await query(get, 'search_journal_papers', { data_source: '工业企业数据库', identification: '双重差分' })
  assert.deepEqual(found.items.map(r => r.id), ['journal:cie-1'])
  assert.deepEqual(Object.keys(found.items[0].matched), ['data_source', 'identification'])
  // A list gives the summary and tags; the reading notes come from get_journal_paper, one paper at a time.
  for (const key of ['analysis', 'data_sources', 'period', 'data_note', 'named_datasets', 'theory', 'full_text']) assert.equal(found.items[0][key], undefined, key)
  assert.equal(found.items[0].read_in_full, true)
  assert.equal(found.scope.searched, 2)
  assert.equal(found.scope.of, 3)
  assert.match(found.scope.note_zh, /本次只查了已结构化的 2 篇/)
  assert.match(found.abstracts, /Not included/)
  // English words find the Chinese paper through its English fields and the glossary.
  const english = await query(get, 'search_journal_papers', { data_source: 'annual survey of industrial firms', identification: 'difference-in-differences' })
  assert.deepEqual(english.items.map(r => r.id), ['journal:cie-1'])
  // Only one paper is read in full: a variable can be found in that one only.
  const variable = await query(get, 'search_journal_papers', { variable: 'TFP' })
  assert.deepEqual([variable.total, variable.scope.searched], [1, 1])
  // Nothing has both: the closest are returned and marked.
  const relaxed = await query(get, 'search_journal_papers', { data_source: 'CRSP', identification: '双重差分' })
  assert.equal(relaxed.relaxed.parameters_matched, 1)
  assert.equal(relaxed.total, 2)
  // Free text alone searches every paper.
  const all = await query(get, 'search_journal_papers', { q: 'untagged' })
  assert.deepEqual([all.total, all.scope.searched, all.scope.of], [1, 3, 3])
  // Filters and one language.
  const zh = await query(get, 'search_journal_papers', { journal: ['jf'], method: ['iv'], lang: 'zh' })
  assert.deepEqual(zh.items.map(r => r.id), ['journal:jf-1'])
  assert.equal(zh.items[0].summary, '有限注意导致动量。')
  assert.equal((await query(get, 'search_journal_papers', { theory: 'limited attention' })).total, 1)
  // The two words of one term in two different parts of a paper are not a match.
  assert.equal((await query(get, 'search_journal_papers', { variable: 'TFP size' })).total, 1, 'two terms may be in two variables')
  assert.equal((await query(get, 'search_journal_papers', { variable: 'financing constraint' })).total, 0,
    '"financing" is only in a control, "constraint" only in the dependent variable: not the phrase')
  assert.equal((await query(get, 'search_journal_papers', { read_in_full: true })).total, 1)
})

test('one paper comes back with only the parts and the language asked for', async () => {
  const get = store()
  const whole = await query(get, 'get_journal_paper', { id: 'journal:cie-1' })
  assert.deepEqual(Object.keys(whole.paper.full_text), ['sample', 'period', 'selection', 'sources', 'variables', 'controls',
    'question', 'object', 'theories', 'model', 'hypotheses', 'methods', 'contributions'])
  const variables = await query(get, 'get_journal_paper', { id: 'journal:cie-1', parts: ['variables'], lang: 'zh' })
  assert.deepEqual(Object.keys(variables.paper.full_text), ['variables', 'controls'])
  assert.equal(variables.paper.full_text.variables[0].name, '全要素生产率')
  assert.equal(variables.paper.full_text.variables[0].measure, 'LP 法估计')
  assert.equal(variables.paper.title, '数字化转型与企业生产率', 'the original title stays')
  assert.equal(variables.paper.summary, '用工业企业数据和多时点双重差分，发现数字化转型提高了全要素生产率。')
  const steps = await query(get, 'get_journal_paper', { id: 'journal:cie-1', parts: ['methods'], steps: ['robustness'], lang: 'en' })
  assert.deepEqual(steps.paper.full_text.methods.map(m => m.name), ['Propensity score matching'])
  assert.ok(JSON.stringify(steps).length < JSON.stringify(whole).length / 2)
  const unread = await query(get, 'get_journal_paper', { id: 'journal:jf-1' })
  assert.equal(unread.paper.read_in_full, false)
  assert.match(unread.note, /has not read this paper's full text/)
  await assert.rejects(query(get, 'get_journal_paper', { id: 'journal:missing' }), /not found/)
  assert.ok(!JSON.stringify(whole).includes(ABSTRACT))
})

test('the other tools know the journal papers: listed, searched with the rest, read whole', async () => {
  const get = store()
  const info = (await query(get, 'list_datasets', {})).datasets.find(d => d.dataset === 'journal_papers')
  assert.equal(info.count, 3)
  assert.deepEqual(info.structured, { tagged: 2, with_data_note: 2, with_theory: 1, read_in_full: 1, uses_ai: 0, by_journal: { cie: 1, jf: 1 } })
  const group = (await query(get, 'search_research', { q: '生产率', datasets: ['journal_papers'] })).datasets[0]
  assert.equal(group.total, 1)
  assert.equal(group.items[0].full_text, undefined, 'a search row leaves the long full text to get_journal_paper')
  assert.equal(group.items[0].read_in_full, true)
  assert.ok((await query(get, 'get_record', { dataset: 'journal_papers', id: 'journal:cie-1' })).record.full_text)
  const fresh = await query(get, 'whats_new', { since: '2026-12-01', datasets: ['journal_papers'] })
  assert.deepEqual(fresh.datasets[0].items.map(r => r.id), ['journal:jf-2', 'journal:jf-1'])
})

test('an empty journal search says which journals and years the site holds', async () => {
  const get = store()
  const unknown = await query(get, 'search_journal_papers', { journal: ['经济研究'], q: '货币政策' })
  assert.equal(unknown.total, 0)
  assert.deepEqual(unknown.coverage.journals_not_held, ['经济研究'])
  assert.deepEqual(unknown.coverage.journals_held.map(j => [j.id, j.years]).sort(), [['cie', '2026-2026'], ['jf', '2026-2026']])
  assert.match(unknown.not_found, /not that it does not exist/)
  const early = await query(get, 'search_journal_papers', { journal: ['cie'], to: '2020-12-31' })
  assert.deepEqual(early.coverage.years_not_held, [{ journal: '中国工业经济', held: '2026-2026' }])
  assert.equal((await query(get, 'search_journal_papers', { journal: ['jf'] })).coverage, undefined)
})
