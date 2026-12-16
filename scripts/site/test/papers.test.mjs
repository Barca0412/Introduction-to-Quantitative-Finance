import test from 'node:test'
import assert from 'node:assert/strict'
import { initialState, stateQuery, dateSpan, matches, matrixCounts, publication, entityPath, orderPapers, keywordMatch,
  facetLabel, facetTitle, facetVocabulary } from '../../../docs/.vitepress/theme/components/radar/paperFilters.mjs'
import { createSemanticSession } from '../../../docs/.vitepress/theme/components/radar/semanticSession.mjs'

function paper(id, date, domains, tasks, relevance = 2) {
  return { id, published_date: date, title: `Paper ${id}`, authors: [{ name: 'Wei Zhang' }],
    affiliations: ['南洋理工大学'], finance_domains: domains, task_types: tasks, methods: ['llm'],
    paper_type: 'method', data_market: [], relevance, has_code: false, tldr_zh: '金融风险预测' }
}

test('day, week, month, year and rolling dates use dataset date across a year boundary', () => {
  assert.deepEqual(dateSpan('day', '2026-12-31', '2027-01-03'), ['2026-12-31', '2026-12-31'])
  assert.deepEqual(dateSpan('week', '2027-01-03', '2027-01-03'), ['2026-12-28', '2027-01-03'])
  assert.deepEqual(dateSpan('week', '2026-12-24', '2027-01-03'), ['2026-12-21', '2026-12-27'])
  assert.deepEqual(dateSpan('month', '2027-01-03', '2027-01-03'), ['2027-01-01', '2027-01-03'])
  assert.deepEqual(dateSpan('year', '2027-01-03', '2027-01-03'), ['2027-01-01', '2027-01-03'])
  assert.deepEqual(dateSpan('30d', '2027-01-03', '2027-01-03'), ['2026-12-05', '2027-01-03'])
  assert.deepEqual(dateSpan('90d', '2027-01-03', '2027-01-03'), ['2026-10-06', '2027-01-03'])
  assert.deepEqual(dateSpan('all', '2027-01-03', '2027-01-03'), ['', '2027-01-03'])
})

test('shared deep links and aliases survive a state/URL round trip', () => {
  const state = initialState('?range=all&domain=credit-banking,fin-nlp&task=forecasting&core=1&code=1&mode=sem&q=fraud&sort=rel', '2026-11-14')
  assert.deepEqual(initialState(stateQuery(state, '2026-11-14'), '2026-11-14'), state)
  assert.equal(initialState('?date=2026-11-01', '2026-11-14').range, 'day')
  assert.equal(initialState('?d=2026-11-01&search=semantic', '2026-11-14').mode, 'sem')
  assert.equal(initialState('?range=broken&d=bad', '2026-11-14').anchor, '2026-11-14')
})

test('every domain/task grid count equals its all-history linked paper list', () => {
  const rows = [paper('1', '2020-01-01', ['a'], ['x']), paper('2', '2026-11-14', ['a', 'b'], ['x', 'y'], 3),
    paper('3', '2025-02-01', ['b'], ['y']), paper('4', '2026-11-13', ['c'], ['x', 'z']), paper('5', '2024-04-12', ['a'], ['z'])]
  const grid = matrixCounts(rows)
  assert.equal(Object.keys(grid.counts).length, 7)
  for (const [cell, count] of Object.entries(grid.counts)) {
    const [domain, task] = cell.split('|')
    const state = initialState(`range=all&domain=${domain}&task=${task}`, '2026-11-14')
    assert.equal(rows.filter((row) => matches(row, state, dateSpan(state.range, state.anchor, '2026-11-14'))).length, count, cell)
  }
})

test('facet selections OR within one group and AND between groups; keyword search uses public text', () => {
  const rows = [paper('1', '2026-11-14', ['a'], ['x']), paper('2', '2026-11-14', ['b'], ['y'], 3), paper('3', '2026-11-14', ['c'], ['x'])]
  const state = initialState('range=all&domain=a,b&task=x', '2026-11-14')
  assert.deepEqual(rows.filter((row) => matches(row, state, ['', '2026-11-14'])).map((row) => row.id), ['1'])
  assert.equal(keywordMatch(rows[0], '南洋理工'), true)
  assert.equal(keywordMatch(rows[0], 'Wei Zhang'), true)
  assert.equal(keywordMatch({ ...rows[0], abstract: 'secret abstract text' }, 'secret abstract'), false)
})

test('NBER is a working paper; different people with the same name link by identity only', () => {
  assert.equal(publication({ id: 'nber:w35987', venue: { name: 'NBER 工作论文' } }), 'working-paper')
  assert.equal(publication({ id: 'ssrn:7808219', venue: { name: 'SSRN' } }), 'working-paper')
  assert.equal(publication({ id: 'doi:10.1145/example', venue: { status: 'accepted' } }), 'accepted')
  assert.equal(entityPath('author', { name: 'Wei Zhang', page: 'a123' }), '/arxiv/author?id=a123')
  assert.equal(entityPath('author', { name: 'Wei Zhang', page: 'a456' }), '/arxiv/author?id=a456')
  assert.equal(entityPath('author', { id: 'A789', name: 'Wei Zhang', page: '' }), '')
  assert.equal(entityPath('institution', { page: 'name:a/b' }), '/arxiv/institution?id=name%3Aa%2Fb')
})

test('semantic order is deterministic and excludes papers without a vector', () => {
  const rows = [paper('1', '2026-11-14', [], []), paper('2', '2026-11-13', [], [], 3), paper('3', '2026-11-12', [], [])]
  const state = initialState('range=all&mode=sem&q=trading', '2026-11-14')
  const scores = { 1: .2, 2: .7 }
  const found = rows.filter((row) => matches(row, state, ['', '2026-11-14'], { scores }))
  assert.deepEqual(orderPapers(found, 'new', scores).map((row) => row.id), ['2', '1'])
})

// loadTaxonomy(code) gives names in the page's language; these stand in for both.
const TAX_ZH = { finance_domains: new Map([['credit-banking', '信用、银行与支付'], ['general', '通用金融（多领域）']]), data_markets: new Map([['us', '美股'], ['none', '无或未说明']]) }
const TAX_EN = { finance_domains: new Map([['credit-banking', 'Credit, banking & payments'], ['general', 'General finance']]), data_markets: new Map([['us', 'US stocks'], ['none', 'None / not stated']]) }

test('Chinese labels are unchanged: short names, publication, discipline and group titles', () => {
  assert.equal(facetLabel(TAX_ZH, 'domain', 'credit-banking', 'zh', true), '信用银行')
  assert.equal(facetLabel(TAX_ZH, 'domain', 'credit-banking', 'zh'), '信用、银行与支付')
  assert.equal(facetLabel(TAX_ZH, 'domain', 'credit-banking'), '信用、银行与支付')
  assert.equal(facetLabel(null, 'pub', 'working-paper', 'zh'), '工作论文')
  assert.equal(facetLabel(null, 'discipline', 'finance-econ', 'zh', true), '金融经济')
  assert.equal(facetTitle('domain'), '金融领域')
  assert.equal(facetTitle('pub', 'zh'), '发表状态')
  assert.deepEqual(facetVocabulary(TAX_ZH, 'domain', 'zh'), [
    { id: 'credit-banking', name: '信用、银行与支付', short: '信用银行' }, { id: 'general', name: '通用金融（多领域）', short: '通用金融' }])
  assert.deepEqual(facetVocabulary(null, 'pub', 'zh').map((item) => item.name), ['已发表', '已录用', '工作论文', '预印本'])
})

test('English labels come from the English taxonomy and the papers text table', () => {
  assert.equal(facetLabel(TAX_EN, 'domain', 'credit-banking', 'en', true), 'Credit, banking & payments')
  assert.equal(facetLabel(TAX_EN, 'domain', 'general', 'en'), 'General finance')
  assert.equal(facetLabel(null, 'pub', 'working-paper', 'en'), 'Working paper')
  assert.equal(facetLabel(null, 'pub', 'unknown-status', 'en'), 'unknown-status')
  assert.equal(facetLabel(null, 'discipline', 'cs', 'en', true), 'Computer science')
  assert.equal(facetTitle('domain', 'en'), 'Finance domain')
  assert.deepEqual(facetVocabulary(TAX_EN, 'market', 'en'), [{ id: 'us', name: 'US stocks', short: 'US stocks' }])
  for (const [id, item] of facetVocabulary(TAX_EN, 'domain', 'en').entries()) assert.doesNotMatch(item.short, /[\u4e00-\u9fff]/, String(id))
})

test('English keyword search also reads English summaries and keyword names', () => {
  const row = { ...paper('1', '2026-11-14', [], []), tldr_en: 'Credit risk forecasting with LLMs', keywords_std: [{ label: '大语言模型', label_en: 'large language models' }] }
  assert.equal(keywordMatch(row, 'credit risk', 'en'), true)
  assert.equal(keywordMatch(row, 'large language models', 'en'), true)
  assert.equal(keywordMatch(row, '大语言模型', 'en'), true)
  assert.equal(keywordMatch(row, 'credit risk', 'zh'), false, 'Chinese search is unchanged')
  const state = initialState('range=all&q=credit', '2026-11-14')
  assert.equal(matches(row, state, ['', '2026-11-14'], { code: 'en' }), true)
  assert.equal(matches(row, state, ['', '2026-11-14']), false)
})

function mockWorker() {
  return { messages: [], terminated: false, postMessage(message) { this.messages.push(message) }, terminate() { this.terminated = true }, reply(id, vector) { this.onmessage({ data: { id, vector } }) } }
}
test('semantic timeout terminates stuck worker, rejects pending request, and retry creates a fresh worker', async () => {
  const workers = []
  const client = createSemanticSession({ makeWorker: () => { const worker = mockWorker(); workers.push(worker); return worker }, payload: () => ({}), timeoutMs: 10 })
  await assert.rejects(client.embed('slow query'), /timed out/)
  assert.equal(workers[0].terminated, true)
  const retry = client.embed('fresh query')
  assert.equal(workers.length, 2)
  const id = workers[1].messages[0].id
  workers[0].reply(id - 1, [99])
  workers[1].reply(id, [.2, .3])
  assert.deepEqual(await retry, [.2, .3])
  client.stop()
})
test('out-of-order worker replies are correlated; stop rejects all pending work', async () => {
  const worker = mockWorker()
  const client = createSemanticSession({ makeWorker: () => worker, payload: () => ({}), timeoutMs: 1000 })
  const old = client.embed('old'), current = client.embed('current')
  worker.reply(worker.messages[1].id, [2]); worker.reply(worker.messages[0].id, [1])
  assert.deepEqual(await current, [2]); assert.deepEqual(await old, [1])
  const pending = client.embed('pending')
  client.stop()
  await assert.rejects(pending, /cancelled/)
  assert.equal(worker.terminated, true)
})
