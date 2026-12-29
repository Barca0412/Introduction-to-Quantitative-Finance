import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { paperDataset, meetingDataset, writeSnapshot } from '../../scripts/site/public_data.mjs'
import { query } from '../queries.mjs'
import { createStore } from '../store.mjs'

const stamp = '2026-12-15T10:00:00Z'
const a = { id: '2612.10101', ar: 1, t: 'Market pricing', a: ['Jane Doe'], d: '2026-12-10', tl: '资产定价', m: ['llm'],
  v: { k: 'conference', n: 'ABC', s: 'accepted' }, u: 'https://example.org/a', dc: 0 }
const b = { ...a, id: 'nber:w101', ar: 0, v: { k: 'working-paper' }, u: 'https://example.org/b', d: '2026-12-09' }
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'radar-test-'))
  const papers = paperDataset({ generated_at: stamp }, [{ record: b }, { record: a, detail: { pe: { limitation: 'Example' } } }])
  const meetings = meetingDataset({ generated: stamp, sources: [{ id: 'afa', name: 'AFA' }],
    items: [{ t: 'Market pricing', a: 'Jane Doe', d: '2027-01-01', u: 'https://example.org/c', s: 'afa', se: 'Pricing' }] })
  const catalog = writeSnapshot(dir, { papers, meetings })
  return { dir, catalog, get: createStore({ dir, fetchFile: () => assert.fail('network access') }) }
}

test('bilingual search, inclusive date range, stable pagination, exact lookup and full-set counts', async () => {
  const { get } = fixture()
  const first = await query(get, 'search_papers', { q: '资产 PRICING', author: 'Doe', method: 'llm', limit: 1 })
  assert.equal(first.total, 2)
  assert.equal(first.items[0].id, a.id)
  assert.equal(first.next_offset, 1)
  assert.ok(!('points' in first.items[0]))
  const last = await query(get, 'search_papers', { offset: first.next_offset })
  assert.equal(last.items[0].status, 'working-paper')
  assert.equal(last.next_offset, null)
  assert.equal((await query(get, 'search_papers', { source: 'nber', from: b.d, to: b.d })).total, 1)
  assert.equal((await query(get, 'get_paper', { id: a.id })).paper.points.en.limitation, 'Example')
  const counts = await query(get, 'aggregate_papers', { group_by: 'source' })
  assert.equal(counts.total, 2)
  assert.equal(counts.overlapping_groups, true)
  assert.equal(counts.groups.length, 3)
  const meetings = await query(get, 'search_meetings', { conference: 'AFA', q: 'pricing' })
  assert.equal(meetings.items[0].meeting_date, '2027-01-01')
})

test('unknown IDs, invalid filters, date inversions and extra arguments fail closed', async () => {
  const { get } = fixture()
  for (const args of [{ limit: 0 }, { offset: -1 }, { from: '2026-02-30' }, { from: a.d, to: b.d }, { url: 'bad' }, { source: 'doi' }]) {
    await assert.rejects(query(get, 'search_papers', args))
  }
  await assert.rejects(query(get, 'get_paper', { id: '../test' }), /not found/)
  await assert.rejects(query(get, 'toString', {}), /Unknown tool/)
})

test('v1 verifies checksums, detects missing data and never reads a path from an untrusted catalog', async () => {
  const { dir, catalog, get } = fixture()
  const part = catalog.datasets.papers.parts[0]
  const file = join(dir, part.file)
  writeFileSync(file, readFileSync(file, 'utf8').replace('Jane Doe', 'John Doe'))
  await assert.rejects(get('papers'), /integrity/)
  const info = await query(get, 'list_datasets', {})
  assert.match(info.datasets[0].unavailable, /integrity/)
  assert.equal(info.datasets[1].count, 1)
  part.file = '../secret'
  writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog))
  await assert.rejects(get('papers'), /filename/)
})

test('live v1 shares a pending download, drops failed reads and never transmits search terms', async () => {
  const { dir } = fixture()
  const paths = []
  const get = createStore({ fetchFile: async path => {
    paths.push(path)
    if (paths.length === 1) throw new Error('offline')
    return readFileSync(join(dir, path.slice('data/v1/'.length)))
  } })
  await assert.rejects(get('papers'), /offline/)
  const [result, data] = await Promise.all([query(get, 'search_papers', { q: 'secret' }), get('papers')])
  assert.equal(result.total, 0)
  assert.equal(data.records.length, 2)
  assert.equal(paths.length, 3)
  assert.doesNotMatch(paths.join(' '), /secret/)
})

test('existing v3 recent and archived files load via the same adapter, with bounded paths and verified counts', async () => {
  const files = new Map([['data/v1/catalog.json', null]])
  function part(file, obj) {
    const bytes = Buffer.from(JSON.stringify(obj))
    files.set('arxiv-data/' + file, bytes)
    return { file, bytes: bytes.length }
  }
  const group = (path, p) => ({
    papers: [part(path + '/papers-0.json', { papers: [p] })],
    details: [part(path + '/details-0.json', { [p.id]: { pz: { result: 'ok' } } })],
  })
  const manifest = { version: 3, total_papers: 2, generated_at: stamp, recent: group('recent', a), archive: [group('archive/2026-12', b)] }
  const load = () => {
    part('manifest.json', manifest)
    return createStore({ fetchFile: async path => { assert.ok(files.has(path)); return files.get(path) } })('papers')
  }
  assert.equal((await load()).records[1].points.zh.result, 'ok')
  manifest.total_papers = 3
  await assert.rejects(load(), /Incomplete/)
  manifest.recent.papers[0].file = '../secret'
  await assert.rejects(load(), /Invalid radar shard/)
})

test('real MCP stdio handshake, discovery, read-only calls, resource, errors and recovery', async t => {
  const { dir } = fixture()
  const client = new Client({ name: 'test', version: '1' })
  const server = fileURLToPath(new URL('../server.mjs', import.meta.url))
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server, '--data-dir', dir] }))
  t.after(() => client.close())
  const { tools } = await client.listTools()
  assert.equal(tools.length, 18)
  assert.ok(tools.every(t => (t.name === 'request_quota' ? !t.annotations.readOnlyHint : t.annotations.readOnlyHint) && !t.annotations.destructiveHint))
  const { contents } = await client.readResource({ uri: 'finpaperradar://catalog' })
  assert.equal(JSON.parse(contents[0].text).datasets[1].count, 1)
  const call = (name, args) => client.callTool({ name, arguments: args })
  assert.equal((await call('get_paper', { id: 'missing' })).isError, true)
  assert.equal((await call('search_papers', { limit: 'many' })).isError, true)
  for (const [name, args, cap] of [['search_papers', {}, 20], ['search_research', { datasets: ['meetings'] }, 10], ['whats_new', { since: '2020-01-01' }, 20], ['discover_papers', { question: 'asset pricing' }, 20]]) {
    const large = await call(name, { ...args, limit: 50 })
    assert.ok(!large.isError, name + ' answers when asked for more rows than it gives: ' + large.content[0].text)
    assert.match(large.structuredContent.limit_note, new RegExp('at most ' + cap + '\\.'))
  }
  const result = await call('search_papers', { source: 'nber' })
  assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text))
  assert.equal(result.structuredContent.items[0].id, b.id)
})

test('unified search keeps per-dataset totals, unknown dates and matched news citations', async () => {
  const { dir, get } = fixture()
  const [papers, meetings] = await Promise.all([get('papers'), get('meetings')])
  const reports = { generated_at: stamp, source: 'https://example.org/reports', records: [
    { id: 'report:b', title: 'Market pricing', broker: '乙证券', date: null, code_urls: ['https://example.org/code'] },
    { id: 'report:a', title: 'Market pricing', broker: '甲证券', date: '2026-01-01', code_urls: [] },
  ] }
  const links = [{ name: 'Media', url: 'https://example.org/media' }, { name: '央行', name_en: 'Bank', official: true, url: 'https://example.org/bank' }]
  const news = { generated_at: stamp, source: 'https://example.org/news', records: [
    { id: 'news:a', title: 'Market pricing', date: '2026-02-02', kind: 'regulation', links },
  ] }
  writeSnapshot(dir, { papers, meetings, reports, news })
  const store = createStore({ dir })
  const search = args => query(store, 'search_research', args)
  const hit = await search({ q: 'market', limit: 1, datasets: ['papers', 'meetings', 'reports', 'news'] })
  assert.equal(hit.partial, false)
  assert.deepEqual(hit.datasets.map(d => d.total), [2, 1, 2, 1])
  assert.equal(hit.datasets[2].next_offset, 1)
  assert.equal(hit.datasets[2].items[0].id, 'report:a')
  assert.equal((await search({ datasets: ['reports'], to: stamp.slice(0, 10) })).datasets[0].total, 1)
  const report = (await search({ broker: '乙', has_code: true })).datasets[0]
  assert.equal(report.items[0].date, null)
  assert.equal((await query(store, 'get_record', { dataset: 'reports', id: 'report:b' })).record.code_urls.length, 1)
  const event = (await search({ provider: 'bank', official_only: true })).datasets[0].items[0]
  assert.equal(event.url, links[1].url)
  assert.equal((await query(store, 'get_record', { dataset: 'news', id: event.id })).record.links.length, 2)
  await assert.rejects(search({ broker: '乙', kind: 'research' }))
  await assert.rejects(search({ datasets: ['papers'], has_code: true }))
  await assert.rejects(search({ datasets: ['secret'] }))
  await assert.rejects(query(store, 'get_record', { dataset: 'reports', id: event.id }), /not found/)
})

test('two-dataset snapshots stay usable and report unavailable sources instead of zero matches', async () => {
  const { get } = fixture()
  const results = await query(get, 'search_research', { q: 'missing' })
  assert.equal(results.partial, true)
  assert.equal(results.datasets[0].total, 0)
  assert.equal(results.datasets[2].total, undefined)
  assert.match(results.datasets[2].unavailable, /unavailable/)
  assert.deepEqual(await get.names(), ['papers', 'meetings'])
  await assert.rejects(query(get, 'search_research', { datasets: ['news'] }), /unavailable/)
})
