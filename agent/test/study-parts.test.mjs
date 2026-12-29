// get_paper parts, and compare_papers reading the experiment from the full-text breakdown.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { query } from '../queries.mjs'
import { P, fixture } from './fixture.mjs'

const study = {
  type: 'method', question_en: 'Can LLMs mine alphas?', question_zh: '大模型能挖因子吗？',
  data: [{ name: 'CSI 1000', market_en: 'China A-shares', assets_en: 'CSI 1000 constituents', split_en: '2024 train, 2025 test', frequency: 'daily', where: '§4.1' }],
  code: { public: true, links: ['https://github.com/example/alpha'] },
  results: [{ table: 'Table 2', metric: 'IC', ours: '0.061' }],
}

test('get_paper parts keeps only the parts asked for and a short paper record', async () => {
  const { get } = fixture({ studies: { [P.mining.id]: study } })
  const some = await query(get, 'get_paper', { id: P.mining.id, parts: ['data', 'code'], lang: 'en' })
  assert.deepEqual(Object.keys(some.study).sort(), ['code', 'data'])
  assert.equal(some.study.data[0].assets, 'CSI 1000 constituents')
  assert.ok(!('points' in some.paper), 'the long notes are left out when parts are asked for')
  const all = await query(get, 'get_paper', { id: P.mining.id })
  assert.ok('results' in all.study && 'question_zh' in all.study)
})

test('compare_papers reads the experiment from the breakdown when there is no experiments table', async () => {
  const { get } = fixture({ studies: { [P.genetic.id]: study } })
  const result = await query(get, 'compare_papers', { ids: [P.genetic.id, P.options.id] })
  const read = result.papers.find(p => p.id === P.genetic.id)
  assert.equal(read.experiment.data[0].assets, 'CSI 1000 constituents')
  assert.deepEqual(read.experiment.code, { status: "authors' code linked in the paper", links: ['https://github.com/example/alpha'] })
  const unread = result.papers.find(p => p.id === P.options.id)
  assert.equal(unread.experiment, null)
  assert.match(unread.experiment_note, /not read/)
})

test('code a paper only uses is kept apart from the authors\' own', async () => {
  const { studyCode } = await import('../../scripts/site/arxiv_study.mjs')
  const code = studyCode({ code: { public: null, links: [], third_party: ['https://github.com/other/pkg'], data_links: ['https://kaggle.com/c/x'] } })
  assert.equal(code.status, "no link to the authors' code in the paper")
  assert.equal(code.links, undefined)
  assert.deepEqual(code.third_party, ['https://github.com/other/pkg'])
  assert.deepEqual(code.data_links, ['https://kaggle.com/c/x'])
})
