import test from 'node:test'
import assert from 'node:assert/strict'
import { plain, studyBrief, studyBriefs } from '../arxiv_study_brief.mjs'

const method = {
  type: 'method',
  data: [
    { name: 'FinQA', origin: 'existing', public: true },
    { name: 'TAT-QA', origin: 'existing', public: true },
    { name: 'FinLean-Bench', origin: 'constructed' },
    { name: '416 designs', origin: 'synthetic' },
    { name: 'four small models', origin: 'synthetic' },
  ],
  results: [
    { dataset: 'FinQA', metric: '$\\text{Acc}$', ours: '60.1', baseline: 'GPT-4', baseline_value: '62.0', better: 'higher' },
    { dataset: 'FinQA test programs', metric: 'Total', ours: '3,831', baseline: 'Greedy', baseline_value: '4,152', better: 'lower' },
  ],
  baselines: ['a', 'b', 'c'],
  metrics: [{ name: 'Total' }],
  code: { links: ['owner/repo'] },
}

test('a method paper: data by origin, synthetic sets only counted, the result it wins', () => {
  const b = studyBrief(method)
  assert.deepEqual(b.ex, { names: ['FinQA', 'TAT-QA'], n: 2 })
  assert.deepEqual(b.own, { names: ['FinLean-Bench'], n: 1 })
  assert.equal(b.sy, 2)
  assert.deepEqual(b.r, { ds: 'FinQA test programs', m: 'Total', o: '3,831', b: 'Greedy', bv: '4,152' })
  assert.equal(b.nb, 3)
  assert.equal(b.nm, 1)
  assert.equal(b.code, 'https://github.com/owner/repo')
  assert.equal(b.f, undefined)
})

test('an empirical paper leads with its first finding; a benchmark with its best score', () => {
  const emp = studyBrief({ type: 'empirical', parts: [{ kind: 'finding', name_zh: '结论', name_en: 'Finding' }], results: method.results })
  assert.deepEqual(emp.f, { zh: '结论', en: 'Finding' })
  assert.equal(emp.r, undefined)
  const bench = studyBrief({ type: 'benchmark', scores: [{ dataset: 'Accounting', metric: 'Accuracy %', better: 'higher',
    rows: [{ model: 'A', value: '65.87' }, { model: 'B', value: '78.44' }, { model: 'C', value: '-' }] }] })
  assert.deepEqual(bench.s, { ds: 'Accounting', m: 'Accuracy %', model: 'B', v: '78.44', n: 3 })
})

test('the backtest line counts the stated settings', () => {
  const b = studyBrief({ type: 'method', backtest: true, backtest_notes: { costs: { stated: true }, period: { stated: true }, slippage: { stated: false } } })
  assert.deepEqual(b.bt, [2, 8])
})

test('TeX that plain text cannot show leaves the row out', () => {
  assert.equal(plain('$\\text{MSE}$ (\\%)'), 'MSE (%)')
  assert.equal(plain('$\\alpha_t$'), null)
  const b = studyBrief({ type: 'method', results: [{ dataset: 'X', metric: '$\\frac{a}{b}$', ours: '1', baseline: 'Y', baseline_value: '2' }] })
  assert.equal(b, null)
})

test('every reading on this machine has a brief without TeX, and the file stays small', () => {
  const briefs = studyBriefs()
  const text = JSON.stringify(briefs)
  assert.ok(text.length < 1024 * 1024, `${text.length} bytes`)
  assert.ok(!/\\[a-z]/i.test(text.replace(/\\[nrt"\\/]/g, '')), 'no TeX commands')
  for (const brief of Object.values(briefs)) assert.ok(brief.k)
})
