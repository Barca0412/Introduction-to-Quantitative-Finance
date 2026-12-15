import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { meetingDataset, paperDataset, writeSnapshot, sha256 } from '../public_data.mjs'

const manifest = { generated_at: '2026-12-15T00:00:00Z', history_papers: 40000 }
const row = (id, ar, v) => ({
  record: { id, ar, v, a: ['Lee'], d: '2026-01-01', t: 'title', abstract: 'private' },
  detail: { pz: { problem: '问题' }, internal: 'private' },
})

test('only public fields, separate source tags and publication status', () => {
  const data = paperDataset(manifest, [
    row('2612.1000', 1, { k: 'workshop', s: 'accepted', o: 1, t: 'Oral' }),
    row('2612.1001', 1, { k: 'journal', s: 'published' }),
    row('2612.1002', 1), row('nber:w1000', 0), row('doi:10.0000/a', 0),
  ])
  const records = data.records
  assert.deepEqual(records.map(p => p.status), ['accepted', 'published', 'preprint', 'working-paper', 'unknown'])
  assert.deepEqual(records[0].sources, ['arxiv', 'conference'])
  assert.deepEqual(records[1].sources, ['arxiv', 'journal'])
  assert.equal(records[0].venue.decision, 'Oral')
  assert.match(records[3].radar_url, /\/arxiv\/paper\/nber-w1000\/$/)
  assert.equal(records[4].points.zh.problem, '问题')
  assert.doesNotMatch(JSON.stringify(data), /private|history_papers/)
})

test('conference URLs can refer to more than one talk, meeting dates stay separate', () => {
  const item = { s: 'afa', d: '2027-01-01', u: 'https://example.org/session', a: 'A', se: 'Economics' }
  const { records } = meetingDataset({ sources: [], items: [{ ...item, t: 'A' }, { ...item, t: 'B' }] })
  assert.notEqual(records[0].id, records[1].id)
  assert.equal(records[0].meeting_date, '2027-01-01')
  assert.ok(!('status' in records[0]))
})

test('exports are reproducible, byte-accurate and split on record boundaries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'radar-catalog-'))
  const data = paperDataset(manifest, [row('b', 1), row('a', 1)])
  data.records.forEach(p => { p.title = '测'.repeat(750000) })
  const first = writeSnapshot(dir, { papers: data })
  data.records.reverse()
  assert.deepEqual(writeSnapshot(dir, { papers: data }), first)
  assert.equal(first.datasets.papers.parts.length, 2)
  for (const part of first.datasets.papers.parts) {
    const bytes = readFileSync(join(dir, part.file))
    assert.equal(sha256(bytes), part.sha256)
    assert.equal(bytes.length, part.bytes)
    assert.equal(JSON.parse(bytes).length, part.count)
  }
  assert.deepEqual(writeSnapshot(dir, {}), { version: 1, datasets: {} })
})
