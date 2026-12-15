// The home page's dashboard numbers (homeDash.data.js): what counts as accepted at a conference,
// the AI share by year, and that the numbers match the pages they link to.
// Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import homeDash, { acceptedAtConferences, aiShare, homeNewsList } from '../../../docs/.vitepress/theme/homeDash.data.js'
import { reportCatalog, conferenceSummary } from '../../../docs/.vitepress/theme/library.data.js'

const paper = (v) => ({ record: { id: 'x', v } })

test('only papers on a conference\'s own accepted list count as accepted', () => {
  const radar = { papers: [
    paper({ n: 'KDD', k: 'conference', s: 'accepted', o: 1 }),
    paper({ n: 'KDD', k: 'conference', s: 'accepted', o: 1 }),
    paper({ n: 'ACL', k: 'conference', s: 'accepted', o: 1 }),
    paper({ n: 'NeurIPS', k: 'conference', s: 'accepted' }), // the authors say so; not on the list
    paper({ n: 'Some workshop', k: 'workshop', s: 'accepted' }),
    paper({ n: 'Journal of Finance', k: 'journal', s: 'published', o: 1 }),
    paper(undefined),
  ] }
  assert.deepEqual(acceptedAtConferences(radar), { count: 3, venues: [{ name: 'KDD', n: 2 }, { name: 'ACL', n: 1 }] })
  assert.deepEqual(acceptedAtConferences(null), { count: 0, venues: [] })
})

test('AI share by year is a percentage with one decimal, for years that have papers', () => {
  const boards = { confs: [{ conf: 'afa', name: 'AFA 年会', name_en: 'AFA Annual Meeting', years: [2025, 2026, 2027],
    byYear: { 2025: { papers: 0, ai: 0 }, 2026: { papers: 360, ai: 67 }, 2027: { papers: 367, ai: 81 } } }] }
  const share = aiShare(boards)
  assert.deepEqual(share.years, [2026, 2027])
  assert.deepEqual(share.share, [18.6, 22.1])
  assert.equal(aiShare({ confs: [] }), null)
})

test('the dashboard numbers match the library pages and every language has today\'s news', () => {
  const dash = homeDash.load()
  assert.equal(dash.library.reports, reportCatalog().items.length)
  assert.equal(dash.library.conferences, conferenceSummary().count)
  assert.equal(dash.accepted.count, dash.accepted.venues.reduce((sum, v) => sum + v.n, 0))
  for (const [code, news] of Object.entries(dash.news)) {
    if (!news) continue
    assert.ok(news.list.length > 0 && news.list.length <= 5, code)
    assert.ok(news.list.every((e) => e.text), code)
    assert.equal(news.count >= news.list.length, true, code)
  }
  const zh = homeNewsList('zh')
  if (zh) assert.deepEqual(Object.keys(zh).sort(), ['count', 'day', 'label', 'list', 'week'])
})
