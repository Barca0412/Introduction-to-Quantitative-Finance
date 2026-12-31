import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { writeSnapshot } from '../../scripts/site/public_data.mjs'
import { glossary, matches } from '../../docs/.vitepress/theme/components/agent/research.mjs'
import { query, tools, MAX_QUESTION } from '../queries.mjs'
import { P, EXTRAS, fixture, datasets, vectorsExtra } from './fixture.mjs'

const ids = result => result.items.map(item => item.id)

test('a term matches its translation, but only at the start of a word', () => {
  assert.ok(matches('因子挖掘', ['Formulaic alpha mining']))
  assert.ok(matches('alpha mining', ['用大模型做因子挖掘']))
  assert.ok(matches('大模型因子挖掘', ['LLM-driven alpha mining']), 'Chinese without spaces is cut into known words')
  assert.ok(matches('期权', ['Option pricing']))
  assert.ok(!matches('期权', ['Adoption of mobile banking']), '"option" must not be found inside "adoption"')
  assert.ok(!matches('强化学习', ['Supervised learning']))
  assert.deepEqual(glossary.terms('强化学习交易成本'), ['强化学习', '交易成本'])
})

test('search finds papers across languages and says so when it had to relax the query', async () => {
  const { get } = fixture()
  assert.deepEqual(ids(await query(get, 'search_papers', { q: '因子挖掘' })).sort(), [P.genetic.id, P.mining.id, P.novector.id].sort())
  // Taught by the snapshot's taxonomy, not by the built-in list.
  assert.deepEqual(ids(await query(get, 'search_papers', { q: '期限溢价' })), [P.banking.id])
  const relaxed = await query(get, 'search_papers', { q: 'alpha mining quantum' })
  assert.equal(relaxed.relaxed.most_terms_in_one_record, 1)
  assert.ok(relaxed.total >= 3)
  assert.equal((await query(get, 'search_papers', { q: 'quantum annealing' })).total, 0)
  assert.equal((await query(get, 'search_research', { q: '大语言模型 因子挖掘', datasets: ['reports'] })).datasets[0].total, 1)
})

test('papers carry task, market, type, code and affiliation, and can be filtered by them', async () => {
  const { get } = fixture()
  const { paper } = await query(get, 'get_paper', { id: P.mining.id })
  assert.deepEqual([paper.tasks, paper.markets, paper.paper_type, paper.code_urls, paper.code_stated, paper.affiliations],
    [['signal-mining'], ['a-share'], 'method', ['https://github.com/example/alpha'], true, ['Hunan University']])
  assert.deepEqual(paper.terms[0], { id: 'k1', zh: '因子挖掘', en: 'alpha mining' })
  const only = async args => ids(await query(get, 'search_papers', { limit: 20, ...args })).sort()
  assert.deepEqual(await only({ task: 'signal-mining', market: 'a-share' }), [P.mining.id, P.novector.id])
  assert.deepEqual(await only({ has_code: true }), [P.mining.id, P.options.id])
  assert.deepEqual(await only({ paper_type: 'benchmark' }), [P.options.id])
  assert.deepEqual(await only({ affiliation: 'hunan' }), [P.mining.id])
  const listed = (await query(get, 'list_datasets', {})).datasets.find(d => d.dataset === 'papers')
  assert.ok(listed.tasks.includes('signal-mining') && listed.markets.includes('options') && listed.paper_types.includes('benchmark'))
  assert.equal(listed.with_code_link, 2)
  assert.match(listed.scope, /not all of arXiv/)
  const groups = (await query(get, 'aggregate_papers', { group_by: 'market' })).groups
  assert.equal(groups.find(g => g.value === 'us').count, 2)
})

test('discover_papers ranks by keywords and neighbours, explains each hit and returns a task id', async () => {
  const { get } = fixture()
  const found = await query(get, 'discover_papers', {
    question: '现在用大模型做因子挖掘，相比传统遗传规划到底有什么提升？', keywords: ['LLM', 'alpha mining', 'genetic programming'] })
  assert.deepEqual(ids(found).slice(0, 2).sort(), [P.genetic.id, P.mining.id])
  assert.ok(!ids(found).includes(P.banking.id))
  const first = found.items.find(i => i.id === P.mining.id)
  assert.deepEqual(first.matched_keywords, ['LLM', 'alpha mining'])
  assert.equal(first.found_by, 'keywords')
  assert.equal(first.has_code, true)
  assert.ok(!('points' in first))
  assert.match(found.task_id, /^[a-f0-9]{12}$/)
  assert.deepEqual(found.keywords_without_any_match, [])
  assert.match(found.scope, /Only AI x finance papers/)
  assert.equal((await query(get, 'discover_papers', { question: 'same task', keywords: ['alpha'], task_id: 'task_123456' })).task_id, 'task_123456')

  const filtered = await query(get, 'discover_papers', { question: 'alpha mining on US data', keywords: ['alpha mining'], market: ['us'] })
  assert.deepEqual(ids(filtered), [P.genetic.id])
  assert.deepEqual(ids(await query(get, 'discover_papers', { question: 'alpha mining with code', keywords: ['alpha mining'], has_code: true })), [P.mining.id])

  // A plain question without keywords still works: its own words are searched.
  const plain = await query(get, 'discover_papers', { question: '强化学习交易策略考虑交易成本后是否有效' })
  assert.equal(ids(plain)[0], P.execution.id)
  assert.deepEqual(plain.terms_read_from_question, ['强化学习', '交易成本', '交易'])

  const nothing = await query(get, 'discover_papers', { question: 'quantum annealing for bond auctions', keywords: ['quantum annealing'] })
  assert.deepEqual(nothing.keywords_without_any_match, ['quantum annealing'])
  assert.match(nothing.warning, /None of your keywords/)
})

test('the question is required, kept whole up to the limit and refused beyond it with a clear message', async () => {
  const { get } = fixture()
  await assert.rejects(query(get, 'discover_papers', { keywords: ['alpha'] }))
  await query(get, 'discover_papers', { question: 'alpha '.repeat(600).trim() })
  assert.equal(MAX_QUESTION, 4000)
  await assert.rejects(query(get, 'discover_papers', { question: 'x'.repeat(MAX_QUESTION + 1) }), error => /4000/.test(JSON.stringify(error.issues)))
  await assert.rejects(query(get, 'discover_papers', { question: 'alpha mining', market: 'us' }), 'filters are lists')
  await assert.rejects(query(get, 'discover_papers', { question: 'alpha mining', extra: 1 }))
})

test('related_papers uses vectors, falls back to shared tags, and says which', async () => {
  const { get } = fixture()
  const near = await query(get, 'related_papers', { id: P.mining.id, limit: 2 })
  assert.match(near.basis, /vectors/)
  assert.equal(near.items[0].id, P.genetic.id)
  assert.ok(near.items[0].similarity > 0.9)
  assert.deepEqual(near.items[0].shares.keywords, ['因子挖掘'])
  const tags = await query(get, 'related_papers', { id: P.novector.id, limit: 1 })
  assert.match(tags.basis, /tags/)
  assert.equal(tags.items[0].id, P.mining.id)
  await assert.rejects(query(get, 'related_papers', { id: 'nope' }), /not found/)
  // A snapshot without vectors still answers.
  const { vectors, ...rest } = EXTRAS
  const plain = fixture({ extras: rest })
  assert.equal((await query(plain.get, 'related_papers', { id: P.mining.id, limit: 1 })).items[0].id, P.novector.id)
})

test('get_paper_code returns only what the authors wrote and never claims the code runs', async () => {
  const { get } = fixture()
  const { papers, community_reproductions } = await query(get, 'get_paper_code', { ids: [P.mining.id, P.options.id, P.genetic.id, 'nope'] })
  assert.deepEqual(papers[0].links, [{ url: 'https://github.com/example/alpha', host: 'github.com', kind: 'code repository',
    source: 'written by the authors in the abstract or arXiv comment', checked: false }])
  assert.equal(papers[0].says_code_is_released, true)
  assert.equal(papers[1].links[0].kind, 'model or dataset')
  assert.deepEqual(papers[2].links, [])
  assert.equal(papers[2].closest_papers_with_code[0].id, P.mining.id)
  assert.deepEqual(papers[3], { id: 'nope', found: false })
  assert.equal(community_reproductions, 'not tracked')
})

test('compare_papers shows what was read from the paper and marks the rest as not stated', async () => {
  const { get } = fixture()
  const result = await query(get, 'compare_papers', { ids: [P.mining.id, P.genetic.id, 'nope'] })
  assert.deepEqual(result.not_found, ['nope'])
  assert.deepEqual(result.shared_by_all, { tasks: ['signal-mining'], markets: [], methods: [], domains: ['asset-pricing'] })
  const [read, unread] = result.papers
  assert.deepEqual(read.experiment.conditions.universe, { value: 'CSI 300', where: { page: 6 } })
  assert.deepEqual(read.experiment.not_stated_in_paper, ['transaction_costs'])
  assert.equal(read.experiment.human_review, 'not reviewed by a person')
  assert.equal(unread.experiment, null)
  assert.match(unread.experiment_note, /do not infer/)
  assert.match(result.rules, /NOT STATED/)
  await assert.rejects(query(get, 'compare_papers', { ids: [P.mining.id] }))
  await assert.rejects(query(get, 'compare_papers', { ids: [P.mining.id, 'nope'] }), /Fewer than two/)
})

test('topic_overview lists directions and digests one, with reports and upcoming talks that mention it', async () => {
  const { get } = fixture()
  const list = await query(get, 'topic_overview', {})
  assert.deepEqual(list.topics.map(t => [t.id, t.papers]), [['llm', 1]])
  const topic = await query(get, 'topic_overview', { topic: 'llm' })
  assert.equal(topic.topic.page, 'https://quant.hfthnu.com/arxiv/topic/llm/')
  assert.deepEqual(topic.weekly_counts, [{ week_of: '2026-12-07', papers: 1 }])
  assert.equal(topic.representative[0].id, P.mining.id)
  assert.equal(topic.with_code_total, 1)
  assert.equal(topic.broker_reports_mentioning_it[0].title, '基于大语言模型的因子挖掘')
  assert.deepEqual(topic.by_market, [{ value: 'a-share', count: 1 }])
  await assert.rejects(query(get, 'topic_overview', { topic: 'nope' }), /Unknown topic/)
  // Without the site's digest the direction is still counted from the papers.
  const { topics, ...rest } = EXTRAS
  const plain = await query(fixture({ extras: rest }).get, 'topic_overview', { topic: 'rl' })
  assert.equal(plain.papers, 1)
  assert.equal(plain.weekly_counts, null)
})

test('whats_new counts each collection from a day on and filters papers', async () => {
  const { get } = fixture()
  const all = await query(get, 'whats_new', { since: '2026-12-11' })
  // The fixture has no news: the other collections still answer and the gap is reported.
  assert.equal(all.partial, true)
  const by = Object.fromEntries(all.datasets.filter(d => !d.unavailable).map(d => [d.dataset, d.total]))
  assert.deepEqual(by, { papers: 2, meetings: 1, reports: 0 })
  const filtered = await query(get, 'whats_new', { since: '2026-11-01', task: 'signal-mining', has_code: true })
  assert.deepEqual(filtered.datasets.map(d => [d.dataset, ids(d)]), [['papers', [P.mining.id]]])
  await assert.rejects(query(get, 'whats_new', { since: '2026-11-01', task: 'pricing', datasets: ['news'] }), /only apply to papers/)
})

test('reference files are checksummed, optional, and survive a snapshot copy', async () => {
  const { dir, catalog, get } = fixture()
  assert.deepEqual(Object.keys(catalog.extras), ['taxonomy', 'topics', 'vectors', 'experiments'])
  assert.equal((await get.extra('taxonomy')).terms[0].en, 'term premium')
  await assert.rejects(get.extra('secrets'), /Unknown reference file/)
  const file = join(dir, catalog.extras.topics.file)
  writeFileSync(file, readFileSync(file, 'utf8').replace('LLMs', 'XLMs'))
  await assert.rejects(get.extra('topics'), /integrity/)
  // Old snapshots have no reference files at all.
  const old = fixture({ extras: {} })
  assert.equal(old.catalog.extras, undefined)
  assert.equal(await old.get.extra('vectors'), null)
})

test('a hosted server picks up a new deployment of the data without a restart', async () => {
  const { dir, get } = fixture({ storeOptions: { dirTtl: 0 } })
  assert.equal((await query(get, 'search_papers', {})).total, 6)
  const next = datasets()
  next.papers.records = next.papers.records.slice(0, 2)
  writeSnapshot(dir, next, { vectors: vectorsExtra() })
  await query(get, 'search_papers', {})            // notices the change
  await new Promise(done => setTimeout(done, 20))
  assert.equal((await query(get, 'search_papers', {})).total, 2)
  assert.equal(await get.extra('topics'), null)
})

test('every tool is read-only, describes itself and accepts a task id', () => {
  assert.deepEqual(Object.keys(tools), ['list_datasets', 'search_research', 'get_record', 'check_papers', 'report_gap', 'request_quota', 'search_papers', 'get_paper', 'aggregate_papers', 'search_meetings',
    'discover_papers', 'related_papers', 'get_paper_code', 'topic_overview', 'compare_papers', 'whats_new', 'search_journal_papers', 'get_journal_paper'])
  for (const [name, tool] of Object.entries(tools)) {
    assert.ok(tool.description.length > 40, name)
    assert.ok('task_id' in tool.inputSchema.shape, name + ' takes task_id')
  }
})
