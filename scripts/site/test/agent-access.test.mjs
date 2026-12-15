import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadNews } from '../news_pages.mjs'
import { newsDataset, reportDataset, sortRecords, writeSnapshot } from '../public_data.mjs'
import { translate } from '../../../docs/.vitepress/theme/i18n/core.mjs'
import { browserSearch, clients, instructions } from '../../../docs/.vitepress/theme/components/agent/access.mjs'

const stamp = '2026-12-14T00:00:00Z'
const row = { t: 'ETF 研究', p: '资料/卖方金工研报/测试/ETF #1.pdf', g: 0, c: ['资料/研报复现代码/ETF/'] }
const reports = reportDataset({ groups: [{ name: '研究' }], items: [
  row, { ...row, p: '其他.pdf', u: 'https://example.org/a', d: '2026-12-10', c: [] },
] }, stamp)

test('broker links use the public reader and code page, preserving null dates and unhosted links', () => {
  const [dated, unknown] = sortRecords('reports', [...reports.records])
  assert.equal(dated.url, 'https://example.org/a')
  assert.equal(unknown.date, null)
  assert.equal(unknown.broker, null)
  assert.match(unknown.url, /\/library\/read\?f=.*ETF%20%231.pdf$/)
  assert.match(unknown.code_urls[0], /\/library\/code\?d=.*\/ETF$/)
  assert.ok(!('p' in unknown))
})

test('news export respects article and event removals and keeps repeated keys in different weeks', () => {
  const root = mkdtempSync(join(tmpdir(), 'agent-news-'))
  const file = join(root, 'site.json'), hidden = join(root, 'hidden.yaml')
  const item = { key: 'same', day: '2026-12-01', week: '2026-w49', zh: '消息', kind: 'research',
    links: [{ url: 'https://example.org/drop', title: 'hidden' }, { url: 'https://example.org/keep', name: 'A' }] }
  writeFileSync(file, JSON.stringify({ generated_at: stamp, events: [
    item, { ...item, key: 'removed' }, { ...item, week: '2026-w50', day: '2026-12-09' },
  ] }))
  writeFileSync(hidden, 'keys: [removed]\nurls: [https://example.org/drop]\n')
  const data = newsDataset(loadNews(file, hidden))
  assert.equal(data.records.length, 2)
  assert.notEqual(data.records[0].id, data.records[1].id)
  assert.equal(data.records[0].url, 'https://example.org/keep')
  assert.doesNotMatch(JSON.stringify(data), /removed|hidden|drop/)
})

test('all clients have localized, copyable lookup and setup instructions', () => {
  for (const code of ['zh', 'en']) {
    const t = (key, vars) => translate(code, key, vars)
    for (const client of clients) {
      const opts = { client, catalog: 'https://example.org/data/v1/catalog.json', q: 'ETF "A"' }
      const question = instructions(t, opts)
      assert.ok(question.includes(JSON.stringify({ q: opts.q, limit: 3 })))
      assert.ok(question.includes(opts.catalog))
      assert.match(question, /search_research/)
      const setup = instructions(t, { ...opts, setup: true })
      assert.ok(setup.includes(client))
      assert.match(setup, /list_datasets/)
      assert.ok(setup.includes({ Codex: 'codex mcp add', 'Claude Code': 'claude mcp add', WorkBuddy: '.workbuddy/mcp.json' }[client]))
    }
  }
})

test('browser search loads verified arrays, caches them and never sends the query', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-preview-'))
  writeSnapshot(dir, { reports })
  const paths = []
  const read = async path => {
    paths.push(path)
    return new Response(readFileSync(join(dir, path)))
  }
  const search = browserSearch('', read)
  assert.equal((await search('ETF')).reports.total, 2)
  assert.equal((await search('sensitive')).reports.total, 0)
  assert.equal(paths.length, 2)
  assert.doesNotMatch(paths.join(' '), /ETF|sensitive/)
  const broken = browserSearch('', path => path === 'catalog.json' ? read(path) : new Response('[]'))
  assert.deepEqual(await broken('ETF'), {})
})
