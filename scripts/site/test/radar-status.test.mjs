// The radar's update line (theme/components/radar/radarStatus.mjs), its build-time data
// (scripts/site/paper_pages.mjs radarSnapshot) and the same time in llms.txt (seo.mjs).
// Run with `npm run test:site`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beijing, scheduleNote, statusParts, statusText, updatedAt } from '../../../docs/.vitepress/theme/components/radar/radarStatus.mjs'
import { radarSnapshot } from '../paper_pages.mjs'
import { radarFacts, radarLine } from '../seo.mjs'

/** A site-data folder whose manifest was rebuilt (generated_at) after the radar's last run (source_last_updated). */
function siteData(manifest = {}, dir = mkdtempSync(join(tmpdir(), 'radar-status-'))) {
  mkdirSync(join(dir, 'recent'), { recursive: true })
  writeFileSync(join(dir, 'recent', 'papers-0.json'), JSON.stringify({ papers: [] }))
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
    total_papers: 664,
    latest_published_date: '2026-12-07',
    // A news deployment rebuilt the manifest on the 11th; the radar itself last ran on the 8th.
    generated_at: '2026-12-11T09:50:00+00:00',
    source_last_updated: '2026-12-08T08:12:31.442591',
    english: { papers: 600 },
    arxiv_schedule: null,
    recent: { papers: [{ file: 'recent/papers-0.json' }], details: [] },
    ...manifest,
  }))
  return dir
}

const WEEKEND = {
  level: 'weekend',
  next_bj: '2026-12-14T09:00+08:00',
  short_zh: 'arXiv 周五、周六不发新论文',
  short_en: 'No arXiv announcements on Fridays or Saturdays',
}

test('last updated is the radar run (source_last_updated), not the manifest rebuild (generated_at)', () => {
  const snap = radarSnapshot(siteData(), new Date('2026-12-11T10:00:00Z'))
  assert.equal(snap.updated, '2026-12-08T08:12:31Z')
  assert.equal(snap.generated, '2026-12-11') // still there, but not what the line shows
  const zh = statusText(snap, 'zh')
  assert.equal(zh, '每天自动更新 · 上次更新 12 月 8 日 16:12（北京时间） · 最新论文 12 月 7 日')
  assert.doesNotMatch(zh, /12 月 11 日|17:50/)
  assert.equal(statusText(snap, 'en'), 'Updated automatically every day · Last updated 8 Dec, 16:12 Beijing time · Newest papers 7 Dec')
  // Never a fixed "updating" claim: the line only states what happened.
  assert.doesNotMatch(zh, /更新中/)
  // Without source_last_updated there is no "last updated" at all (generated_at is not a stand-in).
  const bare = radarSnapshot(siteData({ source_last_updated: null }), new Date('2026-12-11T10:00:00Z'))
  assert.equal(bare.updated, '')
  assert.equal(statusText(bare, 'zh'), '每天自动更新 · 最新论文 12 月 7 日')
})

test('times are shown in Beijing time (UTC+8), across midnight too', () => {
  // The pipeline writes naive ISO strings meaning UTC.
  assert.equal(updatedAt('2026-12-10T20:30:05.123456'), '2026-12-10T20:30:05Z')
  assert.equal(updatedAt('2026-12-11T04:30:00+08:00'), '2026-12-10T20:30:00Z')
  assert.equal(updatedAt(''), '')
  assert.equal(updatedAt('not a time'), '')
  assert.deepEqual(beijing('2026-12-10T20:30:05Z'), { date: '2026-12-11', time: '04:30', datetime: '2026-12-11T04:30+08:00' })
  const parts = statusParts({ updated: '2026-12-10T20:30:05Z', latest: '2026-12-10' }, 'zh')
  assert.deepEqual(parts[1], { text: '上次更新 12 月 11 日 04:30（北京时间）', datetime: '2026-12-11T04:30+08:00' })
  assert.deepEqual(parts[2], { text: '最新论文 12 月 10 日', datetime: '2026-12-10' })
  assert.deepEqual(statusParts(null, 'zh'), [])
})

test('at weekends the line says arXiv does not announce and when the next update is', () => {
  const snap = radarSnapshot(siteData({ arxiv_schedule: WEEKEND, latest_published_date: '2026-12-11', source_last_updated: '2026-12-12T08:05:00' }), new Date('2026-12-12T10:00:00Z'))
  assert.deepEqual(snap.schedule, { level: 'weekend', next: '2026-12-14', short_zh: WEEKEND.short_zh, short_en: WEEKEND.short_en })
  assert.match(statusText(snap, 'zh'), / · arXiv 周末不发布，下次更新周一（12 月 14 日）$/)
  assert.match(statusText(snap, 'en'), / · arXiv does not announce at weekends; next update Mon 14 Dec$/)
  // Holidays and one-off pauses use the calendar's own short text.
  const holiday = { ...snap, schedule: scheduleNote({ ...WEEKEND, level: 'holiday', next_bj: '2026-12-29T09:00+08:00', short_zh: '遇 arXiv 停发', short_en: 'arXiv paused announcements' }, new Date('2026-12-26T00:00:00Z')) }
  assert.match(statusText(holiday, 'zh'), / · 遇 arXiv 停发，下次更新周二（12 月 29 日）$/)
  assert.match(statusText(holiday, 'en'), / · arXiv paused announcements; next update Tue 29 Dec$/)
  // A note whose next announcement is already past at build time is dropped (written by an older run).
  assert.equal(scheduleNote(WEEKEND, new Date('2026-12-14T02:00:00Z')), null)
  assert.equal(scheduleNote(null), null)
  assert.doesNotMatch(statusText(radarSnapshot(siteData({ arxiv_schedule: WEEKEND }), new Date('2026-12-15T00:00:00Z')), 'zh'), /周末/)
})

test('llms.txt gives the same last-updated time, from source_last_updated', () => {
  // radarFacts reads the built site: <outDir>/arxiv-data/manifest.json.
  const out = mkdtempSync(join(tmpdir(), 'radar-status-out-'))
  siteData({}, join(out, 'arxiv-data'))
  const facts = radarFacts(out)
  assert.equal(facts.updated, '2026-12-08T08:12:31Z')
  const [en, zh] = radarLine(facts)
  assert.match(en, /: 664 papers as of 2026-12-08, /)
  assert.match(en, / Last updated 2026-12-08 16:12 Beijing time \(UTC\+8\); newest papers dated 2026-12-07; arXiv announces no new papers on Fridays or Saturdays/)
  assert.match(zh, /截至 2026-12-08 共 664 篇/)
  assert.match(zh, /上次自动更新：北京时间 2026-12-08 16:12，最新论文日期 2026-12-07；/)
  assert.doesNotMatch(en + zh, /2026-12-11/)
})
