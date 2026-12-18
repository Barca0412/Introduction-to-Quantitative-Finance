// When generated pages last changed (scripts/site/page_dates.mjs), for the sitemap's <lastmod>.
// Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fingerprint, pageDates, pageDatesJson, readPageDates, PAGE_DATES_FILE, PAGE_TEMPLATE_VERSION } from '../page_dates.mjs'

const NOW = '2026-12-03T10:00:00.000Z'
const BEFORE = '2026-12-01T21:12:00.000Z'

test('a page keeps its date while its content is unchanged and gets the build time when it changes', () => {
  const previous = {
    '/a/': { h: fingerprint({ summary: 'same' }), d: BEFORE },
    '/b/': { h: fingerprint({ summary: 'old' }), d: BEFORE },
    '/gone/': { h: 'x', d: BEFORE },
  }
  const contents = new Map([['/a/', { summary: 'same' }], ['/b/', { summary: 'new' }], ['/c/', { summary: 'first' }]])
  const dates = pageDates(contents, previous, NOW)
  assert.equal(dates.get('/a/').d, BEFORE)
  assert.equal(dates.get('/b/').d, NOW)
  assert.equal(dates.get('/c/').d, NOW)
  assert.ok(!dates.has('/gone/'))
  // No previous file: every page gets this build's time (never the paper's own date).
  assert.ok([...pageDates(contents, null, NOW).values()].every((v) => v.d === NOW))
})

test('a new field that is empty on a page does not count as a change to it', () => {
  const page = { paper: { title: 'T', authors: [{ n: 'A' }], hasCode: true }, description: 'D' }
  const h = fingerprint(page)
  for (const empty of ['', null, undefined, false, [], {}, { zh: '', en: [] }]) assert.equal(fingerprint({ ...page, paper: { ...page.paper, extra: empty } }), h)
  // A value, a zero, or losing a value is a change; so is the length of a list.
  for (const extra of ['x', 0, true, [''], { zh: 'x' }]) assert.notEqual(fingerprint({ ...page, paper: { ...page.paper, extra } }), h)
  assert.notEqual(fingerprint({ ...page, paper: { ...page.paper, hasCode: false } }), h)
  assert.notEqual(fingerprint({ ...page, paper: { ...page.paper, authors: [] } }), h)
})

test('dates from before empty fields were left out are kept, and the new fingerprint is stored', () => {
  const content = { title: 'T', code: [], note: '' }
  const old = createHash('sha256').update(`${PAGE_TEMPLATE_VERSION}\n${JSON.stringify(content)}`).digest('hex').slice(0, 20)
  assert.notEqual(old, fingerprint(content))
  const dates = pageDates(new Map([['/a/', content], ['/b/', { ...content, title: 'New' }]]), { '/a/': { h: old, d: BEFORE }, '/b/': { h: old, d: BEFORE } }, NOW)
  assert.deepEqual(dates.get('/a/'), { h: fingerprint(content), d: BEFORE })
  assert.equal(dates.get('/b/').d, NOW)
})

test('the published file reads back into the next build', () => {
  const dir = mkdtempSync(join(tmpdir(), 'page-dates-'))
  const dates = pageDates(new Map([['/en/arxiv/paper/x/', { t: 1 }]]), null, NOW)
  const file = join(dir, PAGE_DATES_FILE)
  writeFileSync(file, pageDatesJson(dates, NOW))
  const back = readPageDates(file)
  assert.deepEqual(back, { '/en/arxiv/paper/x/': { h: dates.get('/en/arxiv/paper/x/').h, d: NOW } })
  assert.equal(pageDates(new Map([['/en/arxiv/paper/x/', { t: 1 }]]), back, '2026-12-04T00:00:00.000Z').get('/en/arxiv/paper/x/').d, NOW)
  // Missing or broken files mean "no previous dates", and bad rows are dropped.
  assert.equal(readPageDates(join(dir, 'missing.json')), null)
  assert.equal(readPageDates(undefined), null)
  writeFileSync(join(dir, 'bad.json'), '{not json')
  assert.equal(readPageDates(join(dir, 'bad.json')), null)
  writeFileSync(join(dir, 'rows.json'), JSON.stringify({ pages: { '/ok/': { h: 'a', d: NOW }, '/bad/': { h: 'a', d: 'not a date' }, '/none/': null } }))
  assert.deepEqual(Object.keys(readPageDates(join(dir, 'rows.json'))), ['/ok/'])
})
