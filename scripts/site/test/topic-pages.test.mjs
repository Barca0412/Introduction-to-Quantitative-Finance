import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { parse } from 'yaml'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { validate, loadExperiments, FIELDS, CODE_STATUS } from '../experiments.mjs'
import { loadQuestions, topicMarkdown, topicTitle, topicSeo, topicPath, stated } from '../topic_pages.mjs'
import { writeSnapshot, EXTRAS, sha256 } from '../public_data.mjs'
import { HOSTED } from '../../../docs/.vitepress/theme/components/agent/access.mjs'
import { llmsText } from '../seo.mjs'

const where = { page: 6, section: '4.1' }
const fields = extra => ({ ...Object.fromEntries(Object.keys(FIELDS).map(name => [name, null])), ...extra })
const batch = papers => ({ batch: 'b', extracted_by: 'a model', review: 'not reviewed by a person', papers })
const paper = extra => ({ id: '2612.00001', source: 'https://arxiv.org/abs/2612.00001v1', code_status: 'none', fields: fields(), ...extra })

test('experiment conditions: what the paper does not state stays null, and every value says where it was found', () => {
  validate(batch([paper({ fields: fields({ universe: { value: 'CSI 300', where }, baselines: { value: ['gplearn'], where: { table: 'Table 2' } } }) })]))
  const bad = {
    'has no value': { universe: { value: '', where } },
    'needs where': { universe: { value: 'CSI 300', where: {} } },
    'has no value ': { baselines: { value: 'gplearn', where } },
    'unknown field': { sharpe: { value: '2.1', where } },
  }
  for (const [message, extra] of Object.entries(bad)) assert.throws(() => validate(batch([paper({ fields: fields(extra) })])), new RegExp(message.trim()))
  const { period_test, ...missing } = fields()
  assert.throws(() => validate(batch([paper({ fields: missing })])), /period_test missing \(write null/)
  assert.throws(() => validate(batch([paper({ code_status: 'works' })])), /code_status/)
  assert.throws(() => validate(batch([paper(), paper()])), /appears twice/)
  assert.throws(() => validate({ ...batch([paper()]), review: '' }), /review missing/)
  assert.deepEqual(CODE_STATUS, ['none', 'stated_by_authors', 'link_confirmed', 'run_verified'])
})

test('experiment batches are read from a directory, with who extracted and who reviewed them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'experiments-'))
  assert.equal(loadExperiments(dir), null)
  writeFileSync(join(dir, 'a.json'), JSON.stringify(batch([paper({ fields: fields({ frequency: { value: 'daily', where } }) })])))
  const loaded = loadExperiments(dir)
  assert.deepEqual(Object.keys(loaded.papers), ['2612.00001'])
  assert.deepEqual([loaded.papers['2612.00001'].review, loaded.papers['2612.00001'].extracted_by], ['not reviewed by a person', 'a model'])
  assert.equal(loaded.papers['2612.00001'].fields.universe, null)
  assert.equal(loadExperiments(), null, 'no batch is published before a person has sampled it')
})

test('the five research questions are complete in both languages', () => {
  const questions = loadQuestions()
  assert.deepEqual(questions.map(q => q.id), ['llm-factor-mining', 'quant-agent-evaluation', 'ts-foundation-models', 'rl-trading-costs', 'news-sentiment-markets'])
  for (const q of questions) assert.ok(/[一-鿿]/.test(q.zh) && /^[\x20-\x7e]+$/.test(q.en) && q.keywords.length >= 3, q.id)
})

const item = extra => ({ id: 'a', slug: 'a', title: 'Paper A', date: '2026-12-01', summary: '一句话', status: 'preprint', venue: '', code: [], markets: [], methods: [], ...extra })
test('a direction page as Markdown lists counts, papers and code, and says it is generated', () => {
  const view = { id: 'rl', kind: 'direction', group: 'method', name: '强化学习', otherName: 'Reinforcement Learning', papers: 75, from: '2025-08-04', to: '2026-12-10', withCode: 10, accepted: 42,
    weeks: [{ week: '2026-12-07', n: 2 }], keywords: [{ name: '组合优化', n: 10 }], institutions: [], authors: [], markets: [{ name: '美股', n: 20 }], tasks: [],
    representative: [item({ code: ['https://github.com/x/y'] })], latest: [item({ id: 'b', slug: 'b', title: 'Paper B' })], codePapers: [], reports: [{ title: '研报', broker: '某券商', date: '2026-11-01', url: 'https://example.org/r' }], talks: [] }
  const md = topicMarkdown('zh', view)
  assert.match(md, /^# 强化学习：AI × 金融论文梳理\n/)
  assert.match(md, /收录了 75 篇论文（2025-08-04 至 2026-12-10），其中 42 篇已被会议或期刊录用或发表，10 篇/)
  assert.match(md, /本页地址: https:\/\/quant\.hfthnu\.com\/arxiv\/topic\/rl\//)
  assert.match(md, /- \[Paper A\]\(https:\/\/quant\.hfthnu\.com\/arxiv\/paper\/a\/\) \(2026-12-01\)\n  一句话\n  代码: https:\/\/github\.com\/x\/y/)
  assert.match(md, /2026-12-07: 2/)
  assert.match(md, /只包含本站收录的 AI × 金融论文/)
  assert.ok(!md.includes('undefined'))
  assert.equal(topicPath('en', 'direction', 'rl'), '/en/arxiv/topic/rl/')
  assert.match(topicMarkdown('en', view), /This page: https:\/\/quant\.hfthnu\.com\/en\/arxiv\/topic\/rl\//)
  assert.equal(topicTitle('en', view), '强化学习: AI in Finance Papers')
  assert.ok(topicSeo('zh', view).description.length < 160)
})

test('search titles and descriptions of every English direction and question page fit', () => {
  const tx = parse(readFileSync(new URL('../../arxiv_radar/vocab/taxonomy.yaml', import.meta.url), 'utf8'))
  const views = [
    ...[...tx.finance_domains, ...tx.methods].filter(t => t.id !== 'none').map(t => ({ kind: 'direction', id: t.id, name: t.label_en })),
    ...loadQuestions().map(q => ({ kind: 'question', id: q.id, name: q.en })),
  ]
  assert.ok(views.length >= 26 && views.every(v => v.name))
  for (const view of views) {
    const seo = topicSeo('en', { ...view, papers: 1234, withCode: 567, to: '2026-12-16' })
    const title = seo.title + (seo.suffix ? ' | FinPaperRadar' : '')
    assert.ok(title.length <= 60, `${title.length}: ${title}`)
    assert.ok(seo.description.length <= 155, `${seo.description.length}: ${seo.description}`)
  }
  const list = readFileSync(new URL('../../../docs/en/arxiv/topic/index.md', import.meta.url), 'utf8')
  assert.ok(list.match(/^seoTitle: "(.*)"$/m)[1].length <= 60 && list.match(/^description: "(.*)"$/m)[1].length <= 155)
  // Nothing is said about code when no paper has any.
  for (const code of ['zh', 'en']) for (const kind of ['direction', 'question']) {
    assert.doesNotMatch(topicSeo(code, { kind, id: 'x', name: 'X', papers: 3, withCode: 0, to: '2026-12-16' }).description, /code|代码/)
  }
  assert.match(topicSeo('en', { kind: 'direction', id: 'asset-pricing', name: 'Asset Pricing & Factors', papers: 113, withCode: 13 }).description, /^113 AI-in-finance papers on asset pricing & factors, 13 with public code: /)
})

test('a question page never fills in experiment conditions nobody has read', () => {
  const view = { id: 'q', kind: 'question', name: 'LLM 挖掘因子到底有没有增量？', otherName: 'x', keywords: ['LLM', 'alpha mining'], filters: ['因子与信号挖掘'], reviewed: '', conclusions: [],
    papers: 2, withCode: 0, experimentsRead: 0, from: '2026-01-01', to: '2026-12-01',
    representative: [item({ problem: 'p', method: 'm', result: 'IC 提升', limitation: '只测了 A 股', experiment: null }), item({ id: 'b', slug: 'b', title: 'Paper B', problem: '', method: '', result: '', limitation: '', experiment: null })],
    timeline: [{ id: 'a', slug: 'a', title: 'Paper A', date: '2026-12-01', method: 'm' }], reports: [] }
  const md = topicMarkdown('zh', view)
  assert.match(md, /还没有经过人工梳理/)
  assert.match(md, /实验条件.*还没有从正文里提取/)
  assert.match(md, /\*\*Paper A\*\*: 只测了 A 股/)
  assert.ok(!/Paper B\*\*:/.test(md), 'a paper without a stated result or limitation is not listed there')
  const read = { ...view, experimentsRead: 1, representative: [{ ...view.representative[0], experiment: { fields: { universe: { value: 'CSI 300', where: { page: 6 } }, transaction_costs: null } } }] }
  const withData = topicMarkdown('zh', read)
  assert.match(withData, /- universe: CSI 300 \(page 6\)/)
  assert.match(withData, /- transaction_costs: 未说明/)
})

test('a note that only says the abstract is silent is not shown as a stated limitation', () => {
  assert.equal(stated('摘要未说明。', 'zh'), '')
  assert.equal(stated('摘要未说明具体数据集、回测区间及交易成本敏感性细节。', 'zh'), '')
  assert.equal(stated('摘要未说明代码或数据是否公开；结论基于美股大盘股，泛化性未验证。', 'zh'), '结论基于美股大盘股，泛化性未验证。')
  assert.equal(stated('样本仅两只股票、时间跨度短；摘要未说明其他局限。', 'zh'), '样本仅两只股票、时间跨度短。')
  assert.equal(stated('摘要未说明具体局限性，但指出小增益不稳定。', 'zh'), '指出小增益不稳定。')
  assert.equal(stated('只测了 A 股，未计交易成本。', 'zh'), '只测了 A 股，未计交易成本。')
  assert.equal(stated('The abstract does not state a limitation; it notes that gains were memorized.', 'en'), 'It notes that gains were memorized.')
  assert.equal(stated('Not stated in the abstract.', 'en'), '')
  assert.equal(stated('Covers only two stocks.', 'en'), 'Covers only two stocks.')
  assert.equal(stated(undefined, 'zh'), '')
})

test('reference files travel in the snapshot by content hash, and old catalogs are unchanged', () => {
  const dir = mkdtempSync(join(tmpdir(), 'extras-'))
  const catalog = writeSnapshot(dir, {}, { taxonomy: { tasks: [] }, unknown: { x: 1 }, vectors: null })
  assert.deepEqual(Object.keys(catalog.extras), ['taxonomy'])
  const entry = catalog.extras.taxonomy
  assert.equal(sha256(readFileSync(join(dir, entry.file))), entry.sha256)
  assert.equal(entry.file, 'taxonomy-' + entry.sha256 + '.json')
  assert.ok(!('extras' in writeSnapshot(mkdtempSync(join(tmpdir(), 'extras-')), {})))
  assert.deepEqual(EXTRAS, ['taxonomy', 'topics', 'vectors', 'experiments'])
})

test('the hosted endpoint is not announced before it is switched on', () => {
  assert.equal(HOSTED.live, false)
  const text = llmsText('https://quant.hfthnu.com')
  assert.ok(!text.includes('/mcp'), 'llms.txt does not point at an address that is not up')
  assert.match(text, /\/arxiv\/topic\/<id>\//)
})
