// What a radar paper page shows of its full-text reading (scripts/site/arxiv_study.mjs). Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadStudy, studyView, resultNumber, BACKTEST_ORDER } from '../arxiv_study.mjs'
import { tex } from '../journal_pages.mjs'

const ENTRY = {
  v: 1, type: 'method', question_zh: '给股票排序', question_en: 'Rank stocks',
  task: { input_zh: '日价格', input_en: 'daily prices', output_zh: '排序', output_en: 'a ranking' },
  data: [{ name: 'CSI 300', kind: 'price', frequency: 'daily', period: '2018-01-01 to 2023-12-31', use: ['train', 'test'], origin: 'existing', public: null, where: '§4.1', market_zh: '中国 A 股', market_en: 'China A-shares', provides_zh: '日价格', provides_en: 'daily prices' }],
  parts: [
    { kind: 'objective', name_zh: '损失', name_en: 'Loss', body_zh: '负对数似然\n\n$$\\mathcal{L}=-\\sum_i \\log p_i$$', body_en: 'NLL\n\n$$\\mathcal{L}=-\\sum_i \\log p_i$$' },
    { kind: 'module', name_zh: '编码器', name_en: 'Encoder', body_zh: '把 $x_t$ 编码', body_en: 'Encodes $x_t$' },
  ],
  baselines: ['LSTM'], results: [{ table: 'Table 2', dataset: 'CSI 300', metric: 'RankIC', ours: '0.058', baseline: 'LSTM', baseline_value: '0.041' }],
  contributions: [{ zh: '新模型', en: 'A new model' }], code: { public: true, links: ['https://github.com/x/y'] },
  backtest: true, backtest_notes: { costs: { stated: true, zh: '每笔 0.15%', en: '0.15% a trade', quote: '…', where: '§4.1' } },
  equations_from: 'html',
}

test('studyView: the page language, parts in reading order, equations typeset', () => {
  const zh = studyView(ENTRY, 'zh', tex)
  assert.equal(zh.question, '给股票排序')
  assert.equal(zh.data[0].market, '中国 A 股')
  assert.deepEqual(zh.groups.map((g) => g.kind), ['module', 'objective'])
  assert.ok(zh.groups[1].items[0].body.some((b) => b.math?.includes('katex')))
  assert.equal(zh.backtest.length, BACKTEST_ORDER.length)
  assert.equal(zh.backtest.find((n) => n.key === 'costs').text, '每笔 0.15%')
  assert.equal(zh.backtest.find((n) => n.key === 'slippage').stated, false)
  const en = studyView(ENTRY, 'en', tex)
  assert.equal(en.contributions[0], 'A new model')
  assert.equal(studyView(null), null)
  assert.equal(studyView({ ...ENTRY, backtest: false, backtest_notes: undefined }, 'zh').backtest, null)
})

test('loadStudy: a missing or broken file is no study', () => {
  const dir = mkdtempSync(join(tmpdir(), 'study-'))
  assert.equal(loadStudy(join(dir, 'none.json')).size, 0)
  writeFileSync(join(dir, 'bad.json'), '{not json')
  assert.equal(loadStudy(join(dir, 'bad.json')).size, 0)
  writeFileSync(join(dir, 'ok.json'), JSON.stringify({ '2601.00001': ENTRY }))
  assert.equal(loadStudy(join(dir, 'ok.json')).get('2601.00001').type, 'method')
})

test('results: the better number of the two is marked, whichever way the metric goes', () => {
  assert.equal(resultNumber('5.9*10^{-2}').toFixed(3), '0.059')
  assert.equal(resultNumber('$-$ 15.8'), -15.8)
  assert.equal(resultNumber('0/2,400'), 0)
  const view = studyView({ ...ENTRY, results: [
    { table: 'Table 2', dataset: 'Kalshi test', metric: 'Brier score', better: 'lower', ours: '0.1893', baseline: 'Kalshi price', baseline_value: '0.1626' },
    { table: 'Table 2', dataset: 'CSI 300', metric: 'SR', better: 'higher', ours: '0.210', baseline: 'LCGLN', baseline_value: '0.137' },
  ] }, 'zh', tex)
  assert.deepEqual(view.results.map((r) => r.win), ['base', 'ours'])
})

test('benchmarks: one score table per paper table, the best of each column marked', () => {
  const view = studyView({ ...ENTRY, type: 'benchmark', results: [], scores: [
    { table: 'Table 2', dataset: 'FinQA', metric: 'Accuracy', better: 'higher', rows: [{ model: 'GPT-5', value: '71.2' }, { model: 'Human', value: '88.0' }] },
    { table: 'Table 2', dataset: 'TAT-QA', metric: 'Accuracy', better: 'higher', rows: [{ model: 'Human', value: '90.1' }, { model: 'GPT-5', value: '93.4' }] },
    { table: 'Table 3', dataset: 'FinQA', metric: 'Cost', better: 'lower', rows: [{ model: 'GPT-5', value: '1.2' }, { model: 'Small', value: '0.3' }] },
  ] }, 'zh', tex)
  assert.equal(view.kind, 'benchmark')
  assert.deepEqual(view.scoreTables.map((t) => t.table), ['Table 2', 'Table 3'])
  const [first, second] = view.scoreTables
  assert.deepEqual(first.rows.map((r) => r.key), ['GPT-5', 'Human'])
  assert.deepEqual(first.rows.map((r) => r.cells.map((c) => c.best)), [[false, true], [true, false]])
  assert.deepEqual(second.rows.map((r) => r.cells[0].best), [false, true])
})

test('empirical papers: their findings move from the method to the experiments', () => {
  const view = studyView({ ...ENTRY, type: 'empirical', parts: [
    { kind: 'procedure', name_zh: '步骤', name_en: 'Steps', body_zh: '回归', body_en: 'Regress' },
    { kind: 'finding', name_zh: '发现', name_en: 'Finding', body_zh: '新闻解释三成', body_en: 'News explains a third' },
  ] }, 'zh', tex)
  assert.deepEqual(view.groups.map((g) => g.kind), ['procedure'])
  assert.equal(view.findings[0].name, '发现')
  assert.equal(studyView(ENTRY, 'zh', tex).findings.length, 0)
})

test('loadStudy: several files make one map; DOI papers are filed under a key', async () => {
  const { studyKey } = await import('../arxiv_study.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'study-'))
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ '2601.00001': ENTRY }))
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ [studyKey('doi:10.1609/aaai.v40i30.39730')]: ENTRY }))
  const map = loadStudy([join(dir, 'a.json'), join(dir, 'b.json'), join(dir, 'none.json')])
  assert.equal(map.size, 2)
  assert.ok(map.get('doi_10.1609_aaai.v40i30.39730'))
})

test('paperPaths: study equations are packed and come back the same', async () => {
  const { packAll, unpackAll } = await import('../../../docs/.vitepress/theme/components/library/mathTags.mjs')
  const study = { methods: [{ body: [{ math: '<span class="katex"><span class="mpunct">,</span></span>' }] }], note: 'plain text \uf100 kept', n: 3 }
  const packed = packAll(study)
  assert.ok(JSON.stringify(packed).length < JSON.stringify(study).length)
  assert.deepEqual(unpackAll(packed).methods, study.methods)
  assert.equal(unpackAll(packed).n, 3)
})

test('webLink: links written without https are made openable', async () => {
  const { webLink } = await import('../arxiv_study.mjs')
  assert.equal(webLink('marcusGH/edain_paper'), 'https://github.com/marcusGH/edain_paper')
  assert.equal(webLink('10.5281/zenodo.22022068'), 'https://doi.org/10.5281/zenodo.22022068')
  assert.equal(webLink('github.com/idsia-papers/2026-ecaf'), 'https://github.com/idsia-papers/2026-ecaf')
  assert.equal(webLink('anonymous.4open.science/r/LiMT-F039'), 'https://anonymous.4open.science/r/LiMT-F039')
  assert.equal(webLink('https://x.org/a'), 'https://x.org/a')
  assert.equal(webLink('doi:10.5281/zenodo.24271672'), 'https://doi.org/10.5281/zenodo.24271672')
  assert.equal(webLink('available on request'), '')
})
