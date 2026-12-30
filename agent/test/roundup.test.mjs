// A roundup question ("which papers at KDD, NeurIPS or ACL since 2025, with code and stock pool")
// should be answerable from the site: venue and year filters, the conference papers the site lists
// without radar notes, each paper once, accepted papers first, the stock pools read from the full
// text, and a scope that says which conferences were screened in full. Run with `npm --prefix agent test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync } from 'node:fs'
import { paperDataset, writeSnapshot } from '../../scripts/site/public_data.mjs'
import { csPaperDataset, libraryPaperDataset } from '../../scripts/site/public_sections.mjs'
import { withStudies } from '../../scripts/site/agent_data.mjs'
import { studyUniverses } from '../../scripts/site/arxiv_study.mjs'
import { query, createRosterLimit, rosterPoints, pointsFor } from '../queries.mjs'
import { createStore } from '../store.mjs'

const stamp = '2026-12-15T10:00:00Z'
const base = { ar: 1, a: ['Ann Lee'], dc: 0, fd: ['asset-pricing'], m: ['llm'], tt: ['signal-mining'], dm: ['a-share'], tl: '因子挖掘', te: 'Alpha mining.' }
const accepted = (n, y) => ({ k: 'conference', n: n + ' ' + y, y, s: 'accepted', o: 1 })
const R = {
  // The same KDD paper twice: its arXiv record (read in full) and its proceedings record.
  kdd: { ...base, id: '2501.00001', t: 'Regularized alpha mining with LLMs', d: '2025-01-05', v: accepted('KDD', 2025), u: 'https://arxiv.org/abs/2501.00001' },
  kddDoi: { ...base, id: 'doi:10.1145/kdd.1', ar: 0, t: 'Regularized Alpha Mining with LLMs.', d: '2025-08-01', v: accepted('KDD', 2025), u: 'https://doi.org/10.1145/kdd.1' },
  naacl: { ...base, id: '2603.00002', a: ['Bo Chen'], t: 'Alpha mining agents for NAACL readers', d: '2026-03-01', v: accepted('NAACL', 2026), u: 'https://arxiv.org/abs/2603.00002' },
  findings: { ...base, id: '2605.00003', a: ['Cy Wu'], t: 'Alpha mining from filings', d: '2026-05-01', v: accepted('Findings of ACL', 2026), u: 'https://arxiv.org/abs/2605.00003' },
  icdm: { ...base, id: '2606.00004', a: ['Di Xu'], t: 'Alpha mining on graphs', d: '2026-06-01', v: accepted('ICDM', 2025), u: 'https://arxiv.org/abs/2606.00004' },
  preprint: { ...base, id: '2612.00005', a: ['Ed Yu'], t: 'Alpha mining in the wild', d: '2026-12-01', v: { k: 'preprint' }, u: 'https://arxiv.org/abs/2612.00005' },
  // Same title as the KDD paper, other authors: another paper.
  namesake: { ...base, id: '2611.00006', a: ['Fay Zhou'], t: 'Regularized alpha mining with LLMs', d: '2026-11-01', v: { k: 'preprint' }, u: 'https://arxiv.org/abs/2611.00006' },
}
const studies = new Map([[R.kdd.id, { data: [
  { kind: 'price', market_zh: '中国 A 股', market_en: 'China A-shares', assets_zh: '沪深 300 成分股', assets_en: 'CSI 300 constituents', where: 'p. 5' },
  { kind: 'price', market_zh: '中国 A 股', market_en: 'China A-shares', assets_zh: '中证 1000 成分股', assets_en: 'CSI 1000 constituents', where: 'p. 6' },
  { kind: 'synthetic', market_en: 'Simulated', assets_en: 'random walks' },
] }]])

const SLUG = 'neurips-2025-formulaic-alpha-mining-with-llm-agents'
const cs = {
  date: '2026-12-21', venues: { kdd: 'KDD', neurips: 'NeurIPS', acl: 'ACL', icml: 'ICML' },
  rows: [
    // On the radar already: the radar's record answers for it.
    { id: 'doi:10.1145/kdd.1', venue: 'kdd', year: 2025, t: R.kdd.t, a: R.kdd.a, track: 'main', u: R.kddDoi.u, ai: 'yes', radar: R.kddDoi.id, checked: '2026-11-15' },
    // Not on the radar: listed with the site's summary of it.
    { id: 'proceedings:n1', venue: 'neurips', year: 2025, t: 'Formulaic alpha mining with LLM agents', a: ['Gu Han'], track: 'main', u: 'https://neurips.cc/n1', ai: 'yes', radar: '', checked: '2026-12-01' },
    { id: 'doi:10.18653/acl.2', venue: 'acl', year: 2026, t: 'An alpha mining benchmark', a: ['Hu Jin'], track: 'main', u: 'https://aclanthology.org/2', ai: 'pending', radar: '', checked: '2026-12-02' },
    { id: 'doi:10.18653/acl.3', venue: 'acl', year: 2026, t: 'Alpha mining for poetry', a: ['Iv Ko'], track: 'main', u: 'https://aclanthology.org/3', ai: 'no', radar: '', checked: '2026-12-02' },
    // The radar has it under its arXiv ID without the link: still one paper.
    { id: 'doi:10.1145/kdd.9', venue: 'kdd', year: 2025, t: 'Regularized alpha mining with LLMs', a: ['Ann Lee'], track: 'main', u: 'https://doi.org/10.1145/kdd.9', ai: 'yes', radar: '', checked: '2026-11-15' },
    { id: 'proceedings:i1', venue: 'icml', year: 2021, t: 'Option pricing networks', a: ['Jo Lu'], track: 'main', u: 'https://icml.cc/i1', ai: 'yes', radar: '', checked: '2026-10-01' },
  ],
}
const library = { built: stamp, papers: [{ s: SLUG, t: cs.rows[1].t, tz: '用大模型智能体挖掘公式化因子', y: 2025, v: 'neurips', vn: 'NeurIPS', a: ['Gu Han'],
  zh: '用智能体在沪深 300 上挖因子。', en: 'Agents mine formulaic alphas on CSI 300.' }] }

function fixture(records = Object.values(R), read = studies) {
  const dir = mkdtempSync(join(tmpdir(), 'radar-roundup-'))
  const papers = withStudies(paperDataset({ generated_at: stamp }, records.map(record => ({ record }))), read)
  const datasets = {
    papers,
    library_papers: libraryPaperDataset(library),
    cs_conference_papers: csPaperDataset(cs, r => (r.id === 'proceedings:n1' ? SLUG : '')),
  }
  writeSnapshot(dir, datasets)
  return createStore({ dir, fetchFile: () => assert.fail('network access') })
}
const ask = { question: '2025 年以来顶会上用大模型挖因子的论文', keywords: ['alpha mining'] }

test('a roundup by venue and year lists every conference paper the site has, each once', async () => {
  const get = fixture()
  const r = await query(get, 'discover_papers', { ...ask, venue: 'KDD, NeurIPS, ACL', year_from: 2025, limit: 20 })
  const ids = r.items.map(p => p.id)
  // The KDD paper is one row: the record read in full, the proceedings record named beside it.
  assert.ok(ids.includes(R.kdd.id))
  assert.ok(!ids.includes(R.kddDoi.id))
  assert.deepEqual(r.items.find(p => p.id === R.kdd.id).same_paper, [R.kddDoi.id])
  assert.ok(!ids.some(id => id.startsWith('cs:doi:10.1145/kdd')), 'the radar has both KDD rows')
  // "ACL" is a whole word: Findings of ACL yes, NAACL no. ICDM and the preprint are outside the filter.
  assert.ok(ids.includes(R.findings.id))
  for (const id of [R.naacl.id, R.icdm.id, R.preprint.id, R.namesake.id]) assert.ok(!ids.includes(id), id)
  // Conference papers the radar does not have come from the screened list, with the site's summary.
  const listed = r.items.find(p => p.id === 'cs:proceedings:n1')
  assert.equal(listed.dataset, 'cs_conference_papers')
  assert.equal(listed.on_radar, false)
  assert.equal(listed.library_id, 'library:' + SLUG)
  assert.equal(listed.summary.en, 'Agents mine formulaic alphas on CSI 300.')
  assert.deepEqual(listed.venue, { name: 'NeurIPS', year: 2025 })
  assert.equal(r.items.find(p => p.id === 'cs:doi:10.18653/acl.2').ai_finance, 'pending')
  assert.ok(!ids.includes('cs:doi:10.18653/acl.3'), 'read and found not to be AI x finance')
  assert.ok(!ids.includes('cs:proceedings:i1'), 'too early for year_from')
  assert.equal(r.total, 4)
  // Counts of every match, by venue and year.
  assert.deepEqual(r.by_venue_year, [
    { venue: 'ACL', year: 2026, papers: 2 }, { venue: 'KDD', year: 2025, papers: 1 }, { venue: 'NeurIPS', year: 2025, papers: 1 }])
  // What the site read of the KDD paper: one market, its pools joined, made-up data left out.
  // A list carries the flag; the pools come with get_paper, one paper at a time.
  assert.equal(r.items.find(p => p.id === R.kdd.id).universes, undefined)
  assert.equal(r.items.find(p => p.id === R.kdd.id).has_study, true)
  const { paper } = await query(get, 'get_paper', { id: R.kdd.id })
  assert.deepEqual(paper.universes, [{
    market: { zh: '中国 A 股', en: 'China A-shares' }, assets: { zh: '沪深 300 成分股；中证 1000 成分股', en: 'CSI 300 constituents; CSI 1000 constituents' }, where: 'p. 5' }])
  assert.equal(r.items.find(p => p.id === R.findings.id).has_study, false)
  // The scope says the conferences were screened in full, and only the rest may need another search.
  // Each conference with the years its listed papers span.
  assert.match(r.scope, /Conferences screened in full: ACL \(2026\); ICML \(2021\); KDD, NeurIPS \(2025\)\. The site went through every paper/)
  assert.match(r.scope, /do not search each conference again; 1 of their candidates are not read yet/)
  assert.doesNotMatch(r.scope, /Not screened in full/)
  assert.ok(!('more' in r))
})

test('venues the site did not screen are named, and a long roundup says how much is left', async () => {
  const get = fixture()
  const r = await query(get, 'discover_papers', { ...ask, venue: 'KDD, ICDM', year_from: 2025, limit: 1 })
  assert.match(r.scope, /Not screened in full: ICDM\. The site did not go through these proceedings/)
  assert.equal(r.total, 2)
  assert.equal(r.next_offset, 1)
  assert.match(r.more, /1 more follow.*offset=1\. by_venue_year counts all 2\./)
  assert.equal(r.by_venue_year.reduce((n, g) => n + g.papers, 0), r.total)
})

test('without filters the conference list still counts, and an accepted paper goes ahead of an equal preprint', async () => {
  // Two papers that match alike; the preprint is newer, so only acceptance can put the other first.
  const get = fixture([
    { ...base, id: '2612.10001', a: ['Kim Ng'], t: 'Alpha mining agents', d: '2026-12-10', v: { k: 'preprint' }, u: 'https://arxiv.org/abs/2612.10001' },
    { ...base, id: '2601.10002', a: ['Lu Ma'], t: 'Alpha mining agents.', d: '2026-01-10', v: accepted('KDD', 2026), u: 'https://arxiv.org/abs/2601.10002' },
  ])
  const r = await query(get, 'discover_papers', { ...ask, limit: 20 })
  const at = id => r.items.findIndex(p => p.id === id)
  assert.ok(at('2601.10002') >= 0 && at('2612.10001') >= 0, 'different authors: two papers')
  assert.ok(at('2601.10002') < at('2612.10001'), 'the accepted one first')
  assert.ok(r.items.some(p => p.id === 'cs:proceedings:n1'), 'conference papers off the radar are searched too')
  assert.match(r.scope, /Conferences screened in full/)
})

test('search_papers takes the same venue and year filters, and points to discover_papers for the full list', async () => {
  const get = fixture()
  const acl = await query(get, 'search_papers', { venue: 'ACL', limit: 20 })
  assert.deepEqual(acl.items.map(p => p.id), [R.findings.id])
  assert.match(acl.note, /use discover_papers with venue and year_from/)
  const y2025 = await query(get, 'search_papers', { year_from: 2025, year_to: 2025, limit: 20 })
  assert.deepEqual(y2025.items.map(p => p.id).sort(), [R.icdm.id, R.kdd.id, R.kddDoi.id].sort())
  assert.ok(!('note' in await query(get, 'search_papers', { q: 'alpha', limit: 1 })))
  // Without any collection of conference papers the scope is the radar's own, as before.
  const dir = mkdtempSync(join(tmpdir(), 'radar-roundup-'))
  writeSnapshot(dir, { papers: paperDataset({ generated_at: stamp }, [{ record: R.kdd }]) })
  const bare = await query(createStore({ dir, fetchFile: () => assert.fail('network access') }), 'discover_papers', ask)
  assert.match(bare.scope, /search elsewhere as well\.$/)
  assert.equal(bare.items[0].has_study, undefined, 'a record built without studies has no has_study')
})

test('studyUniverses keeps market data first, one row per market, short', () => {
  const long = 'x'.repeat(300)
  const rows = studyUniverses({ data: [
    { kind: 'news', market_en: 'US equities', assets_en: 'S&P 500 news' },
    { kind: 'qa', market_en: 'Questions', assets_en: 'exam items' },
    { kind: 'price', market_en: 'Crypto', assets_en: long, where: '§4' },
    { kind: 'price', market_en: 'US equities', assets_en: 'S&P 500 constituents', where: 'p. 3' },
    { kind: 'other', market_en: 'Bonds', assets_en: 'Treasuries' },
    { kind: 'other', market_en: 'FX', assets_en: 'G10 pairs' },
  ] })
  assert.deepEqual(rows.map(r => r.market.en), ['US equities', 'Crypto', 'Bonds'])
  assert.equal(rows[0].assets.en, 'S&P 500 news; S&P 500 constituents')
  assert.equal(rows[0].assets.zh, null)
  assert.equal(rows[1].assets.en.length, 200)
  assert.ok(rows[1].assets.en.endsWith('…'))
  assert.deepEqual(studyUniverses(null), [])
  assert.deepEqual(studyUniverses({ data: [{ kind: 'synthetic', assets_en: 'random' }] }), [])
})

test('a conference paper off the radar that the site read in full is flagged in lists, its pools and code one paper at a time', async () => {
  const { withListedStudies } = await import('../../scripts/site/agent_data.mjs')
  const read = new Map([['cs_proceedings_n1', { code: { public: true, links: ['https://github.com/example/n1'] },
    data: [{ kind: 'price', market_en: 'China A-shares', assets_en: 'CSI 300 constituents', where: '§5' }] }]])
  const dir = mkdtempSync(join(tmpdir(), 'radar-roundup-'))
  writeSnapshot(dir, {
    papers: withStudies(paperDataset({ generated_at: stamp }, [{ record: R.kdd }]), studies),
    cs_conference_papers: withListedStudies(csPaperDataset(cs), read),
  })
  const get = createStore({ dir, fetchFile: () => assert.fail('network access') })
  const r = await query(get, 'discover_papers', { ...ask, venue: 'NeurIPS', limit: 5 })
  const row = r.items.find(p => p.id === 'cs:proceedings:n1')
  assert.equal(row.has_study, true)
  // In the list only flags; get_record gives the code link and the pools.
  assert.equal(row.code, undefined)
  assert.equal(row.universes, undefined)
  assert.equal(row.has_code, true)
  const { record } = await query(get, 'get_record', { dataset: 'cs_conference_papers', id: 'cs:proceedings:n1' })
  assert.deepEqual(record.code.links, ['https://github.com/example/n1'])
  assert.equal(record.universes[0].assets.en, 'CSI 300 constituents')
  // Pool filters reach it too.
  assert.deepEqual((await query(get, 'discover_papers', { ...ask, universe: '沪深300', limit: 5 })).items.map(p => p.id).sort(), [R.kdd.id, 'cs:proceedings:n1'].sort())
  // A row the radar has keeps no copy: the radar record answers for it.
  const csRows = (await get('cs_conference_papers')).records
  assert.ok(!('has_study' in csRows.find(x => x.radar_id)))
})

test('an empty answer says the site has not collected it, with what the site covers', async () => {
  const { query } = await import('../queries.mjs')
  const get = await fixture()
  const byAuthor = await query(get, 'search_papers', { author: 'Nobody Atall' })
  assert.equal(byAuthor.total, 0)
  assert.match(byAuthor.not_found, /not that it does not exist/)
  assert.match(byAuthor.scope, /Only AI x finance papers/)
  await assert.rejects(query(get, 'get_paper', { id: '2401.99999' }), /not that it does not exist/)
  const early = await query(get, 'discover_papers', { question: 'factor mining at KDD before 2010', keywords: ['factor'], venue: 'KDD', year_to: 2009 })
  assert.match(early.scope, /outside what the site screened for KDD/)
})

test('a site-wide search says when a word matches nothing, or no record has all the words', async () => {
  const { query } = await import('../queries.mjs')
  const get = await fixture()
  const odd = await query(get, 'search_research', { q: 'zzqxw graphs', datasets: ['papers'] })
  assert.deepEqual(odd.terms_not_found, ['zzqxw'])
  assert.match(odd.warning, /match only the other words/)
  const none = await query(get, 'search_research', { q: 'zzqxw', datasets: ['papers'] })
  assert.match(none.not_found, /not that it does not exist/)
})

test('an empty meeting search lists the series and years the site holds', async () => {
  const { get } = (await import('./fixture.mjs')).fixture()
  const none = await query(get, 'search_meetings', { conference: 'wfa' })
  assert.equal(none.total, 0)
  assert.deepEqual(none.coverage.programs_held, { afa: '2027' })
  assert.match(none.coverage.note, /no programs of the series wfa/)
  const found = await query(get, 'search_meetings', { conference: 'afa' })
  assert.equal(found.coverage, undefined)
})

// Site owner, 2026-12-29: a list gives what the proceedings show plus flags; what the site made
// (summaries in a whole-conference list, study fields, code addresses) comes one paper at a time.
const SITE_MADE = ['summary', 'universes', 'code', 'code_urls', 'points', 'study', 'title_zh']
const noSiteMade = (rows, also = []) => {
  for (const row of rows) for (const key of [...SITE_MADE, ...also]) assert.equal(row[key], undefined, key + ' in ' + row.id)
}

test('a whole conference year lists titles, ids and flags only, 50 at most, and says the list is complete', async () => {
  const get = fixture()
  const r = await query(get, 'discover_papers', { question: 'KDD 2025 的全部论文', venue: 'KDD', year: 2025 })
  assert.deepEqual(r.items.map(p => p.id), [R.kdd.id], 'the arXiv and both proceedings records are one paper')
  noSiteMade(r.items, ['found_by', 'matched_keywords', 'score', 'affiliations', 'summary_zh'])
  assert.deepEqual(Object.keys(r.items[0]).sort(), ['arxiv_id', 'authors', 'has_code', 'has_study', 'id', 'title', 'url', 'venue', 'year'])
  assert.equal(r.items[0].arxiv_id, '2501.00001')
  assert.equal(r.items[0].has_study, true)
  assert.equal(r.total, 1)
  assert.match(r.scope, /these 1 papers are all the AI x finance papers the site found there/)
  assert.deepEqual(r.cost, { points: 1, rule: 'Listing a whole conference year costs 1 point per 20 rows returned.' })
  // A conference paper off the radar comes with its dataset to open it by.
  const neurips = await query(get, 'discover_papers', { question: 'NeurIPS 2025', venue: 'NeurIPS', year: 2025 })
  assert.deepEqual(neurips.items.map(p => [p.dataset, p.id]), [['cs_conference_papers', 'cs:proceedings:n1']])
  noSiteMade(neurips.items, ['library_id', 'site_url'])
  // With keywords it is a topic search again: the summary comes back, the pools and code stay out.
  const topic = await query(get, 'discover_papers', { ...ask, venue: 'KDD, NeurIPS', year: 2025 })
  assert.ok(topic.items.some(p => p.summary), 'a topic search keeps the site\'s summary')
  for (const row of topic.items) for (const key of ['universes', 'code', 'code_urls', 'points']) assert.equal(row[key], undefined, key)
  assert.equal(topic.cost, undefined, 'a topic search is priced by the tool, not by rows')
  // Radar-only listing through search_papers works the same way.
  const radar = await query(get, 'search_papers', { venue: 'KDD', year: 2025 })
  assert.ok(radar.items.length >= 1)
  noSiteMade(radar.items)
})

test('a whole conference year is cut at 50 rows and costs 1 point per 20 rows returned', async () => {
  const many = Array.from({ length: 63 }, (_, i) => ({ ...base, id: '2502.' + String(10000 + i), a: ['Au ' + i], t: 'Alpha mining study number ' + i,
    d: '2025-02-01', v: accepted('KDD', 2025), u: 'https://arxiv.org/abs/2502.' + String(10000 + i) }))
  const get = fixture(many)
  const first = await query(get, 'discover_papers', { question: 'KDD 2025', venue: 'KDD', year: 2025, limit: 200 })
  assert.equal(first.items.length, 50)
  assert.equal(first.total, 64, '63 radar papers and one the site lists off the radar')
  assert.equal(first.cost.points, 3)
  assert.match(first.more, /14 more follow: call again with offset=50/)
  assert.match(first.limit_note, /at most 50/)
  const rest = await query(get, 'discover_papers', { question: 'KDD 2025', venue: 'KDD', year: 2025, offset: 50 })
  assert.equal(rest.items.length, 14)
  assert.equal(rest.cost.points, 1)
  assert.deepEqual([rosterPoints(1), rosterPoints(20), rosterPoints(21), rosterPoints(50)], [1, 1, 2, 3])
  assert.equal(pointsFor(first, 2), 3)
  assert.equal(pointsFor({ items: [] }, 2), 2, 'other calls keep the tool\'s price')
  // A topic search stays at 20 a call.
  assert.equal((await query(get, 'discover_papers', { ...ask, limit: 200 })).items.length, 20)
})

test('each account may list so many whole conference years a day; then it is told so, and the next day it may again', async () => {
  const get = fixture()
  let day = new Date('2026-12-29T08:00:00Z')
  const rosterLimit = createRosterLimit({ perDay: 2, now: () => day })
  const list = (account, args = {}) => query(get, 'discover_papers', { question: 'KDD 2025', venue: 'KDD', year: 2025, ...args }, { account, rosterLimit })
  assert.equal((await list('ann')).lists_left_today, 1)
  assert.equal((await list('ann')).lists_left_today, 0)
  await assert.rejects(list('ann'), /Daily limit reached.*2 whole conference years today/s)
  assert.equal((await list('bo')).lists_left_today, 1, 'one account\'s count is its own')
  // A topic search is not a whole-conference list and is never limited by it.
  assert.ok((await list('ann', { keywords: ['alpha mining'] })).items.length)
  // A whole program of a meeting counts too.
  await assert.rejects(query(get, 'search_meetings', { group_by: 'session' }, { account: 'ann', rosterLimit }), /Daily limit reached/)
  day = new Date('2026-12-30T00:30:00Z')
  assert.equal((await list('ann')).lists_left_today, 1)
  // No account (the CLI, stdio): no limit.
  for (let i = 0; i < 4; i++) await query(get, 'discover_papers', { question: 'KDD 2025', venue: 'KDD', year: 2025 }, { rosterLimit })
  assert.equal(await createRosterLimit({ perDay: 0 }).left('ann'), null, '0 turns the limit off')
})

test('site-wide and code lists give flags, not code addresses', async () => {
  const { fixture: full, P } = await import('./fixture.mjs')
  const { get } = full()
  const reports = await query(get, 'search_research', { datasets: ['reports'], has_code: true, limit: 10 })
  assert.ok(reports.datasets[0].items.length)
  for (const row of reports.datasets[0].items) { assert.equal(row.has_code, true); assert.equal(row.code_urls, undefined) }
  const all = await query(get, 'search_research', { q: 'alpha', limit: 10 })
  for (const group of all.datasets) for (const row of group.items || []) for (const key of ['code_urls', 'code_url', 'universes', 'points', 'data_note', 'full_text']) assert.equal(row[key], undefined, group.dataset + ' ' + key)
  const fresh = await query(get, 'whats_new', { since: '2000-01-01', datasets: ['papers'], limit: 10 })
  for (const row of fresh.datasets[0].items) assert.equal(row.code_urls, undefined)
  const code = await query(get, 'get_paper_code', { ids: [P.mining.id] })
  assert.deepEqual(code.papers[0].links.map(l => l.url), ['https://github.com/example/alpha'], 'one paper at a time the address is there')
})

test('a paper whose code link is only in its full text has code in every list, the same answer each time', async () => {
  // The abstract gives no link; the full text the site read links the authors' code (12-29: LEXICON).
  const read = new Map([[R.naacl.id, { code: { links: ['https://github.com/example/naacl'] } }]])
  const get = fixture(Object.values(R), read)
  const flag = rows => rows.find(p => p.id === R.naacl.id)?.has_code
  assert.equal(flag((await query(get, 'search_papers', { q: 'NAACL readers' })).items), true)
  assert.ok((await query(get, 'search_papers', { q: 'alpha mining', has_code: true, limit: 20 })).items.some(p => p.id === R.naacl.id), 'the has_code filter agrees')
  assert.equal(flag((await query(get, 'whats_new', { since: '2000-01-01', datasets: ['papers'], limit: 20 })).datasets[0].items), true)
  const research = await query(get, 'search_research', { q: 'NAACL readers', limit: 5 })
  assert.equal(flag(research.datasets.find(g => g.dataset === 'papers').items), true)
  assert.equal(flag((await query(get, 'discover_papers', { ...ask, venue: 'NAACL', limit: 20 })).items), true)
  // Still flags only: no address and no study_code in a list.
  for (const row of (await query(get, 'search_papers', { q: 'NAACL readers' })).items) { assert.equal(row.study_code, undefined); assert.equal(row.code_urls, undefined) }
  const datasets = await query(get, 'list_datasets', {})
  assert.equal(datasets.datasets.find(d => d.dataset === 'papers').with_code_link, 1)
})
