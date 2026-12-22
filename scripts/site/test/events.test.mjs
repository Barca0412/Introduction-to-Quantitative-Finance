// 会议、征稿与竞赛（/events/）：时区换算、倒计时、.ics 日历和数据文件。Run with `npm run test:site`.
// 前两个测试覆盖夏令时换算和 .ics 基本格式，其余覆盖时区标注、倒计时、排序和数据文件。
import test from 'node:test'
import assert from 'node:assert/strict'
import { calendar, countdown, display, instant, monthsFrom, soon, timeline, utcOffset, zoneLabel, startDay, upcoming } from '../../../docs/.vitepress/theme/components/events/events.mjs'
import { loadEvents } from '../events.mjs'
import { MESSAGES } from '../../../docs/.vitepress/theme/i18n/messages/index.mjs'

const date = '2026-12-20'
const fixture = () => ({ rows: [{
  id: 'c-2026', field: 'aifin', type: 'workshop', title: ['金融专题研讨会，征稿与议程'.repeat(3), 'Workshop, calls & program'], host: 'Host', checked: date,
  location: 'Shanghai, China', source: 'https://example.org/meeting', call: 'https://example.org/papers',
  dates: [{ kind: 'paper', id: 'full', when: '2026-12-31T23:59', zone: 'AoE' }, { kind: 'meeting', when: '2027-01-18', end: '2027-01-20' }],
}] })

test('event times retain local date precision, day boundaries and DST', () => {
  assert.equal(display('2026-12-31T23:59', 'AoE', true), '2027-01-01 19:59')
  assert.equal(display('2026-12-31', 'AoE', true), '2026-12-31')
  assert.equal(display('2026-06-03T23:59', 'America/Toronto', true), '2026-06-04 11:59')
  assert.equal(display('2026-12-03T23:59', 'America/Toronto', true), '2026-12-04 12:59')
  assert.throws(() => instant('2026-03-08T02:30', 'America/Toronto'), /Invalid/)
  assert.throws(() => instant('2026-02-31'), /Invalid/)
  assert.throws(() => instant('2026-12-12T00:00'), /needs/)
  const bad = fixture()
  bad.rows[0].dates[1].end = '2027-01-12'
  assert.throws(() => timeline(bad), /dates/)
})

test('same ID across languages, calendar updates and withdrawals, incl. custom milestone IDs', () => {
  const data = fixture()
  const nodes = timeline(data)
  assert.equal(nodes[0].id, 'c-2026-full')
  const calendar1 = calendar(nodes, date)
  const lines = calendar1.split('\r\n')
  assert.ok(lines.every((l) => Buffer.byteLength(l) <= 75))
  assert.ok(calendar1.includes('DTSTART:20270101T115900Z\r\n'))
  assert.ok(calendar1.includes('DTEND;VALUE=DATE:20270121\r\n'))
  assert.ok(calendar1.includes('URL:https://example.org/papers'))
  assert.match(calendar1, /LOCATION:Shanghai\\, China/)
  Object.assign(data.rows[0].dates[0], { when: '2027-01-02T23:59', cancelled: true, sequence: 2 })
  const other = calendar(timeline(data), '2026-12-21', 1)
  const uids = (s) => s.match(/^UID:[^\r\n]+/gm)
  assert.deepEqual(uids(calendar1), uids(other))
  assert.match(other, /SEQUENCE:2/)
  assert.match(other, /STATUS:CANCELLED/)
  data.rows.push({ ...data.rows[0], id: 'other' })
  assert.equal(new Set(timeline(data).map((x) => x.id)).size, 4)
  data.rows.push({ ...data.rows[0] })
  assert.throws(() => timeline(data), /ID/)
})

test('time zone labels: AoE, offsets across DST, Beijing time', () => {
  assert.equal(zoneLabel('2027-01-22T23:59', 'AoE'), 'AoE（UTC−12）')
  assert.equal(zoneLabel('2027-01-22T23:59', 'AoE', 1), 'AoE (UTC−12)')
  assert.equal(utcOffset('2027-02-01T23:59', 'America/Los_Angeles'), 'UTC−8')
  assert.equal(utcOffset('2027-03-16T23:59', 'America/Los_Angeles'), 'UTC−7')
  assert.equal(zoneLabel('2027-03-16T23:59', 'America/Los_Angeles'), '美国太平洋时间（UTC−7）')
  assert.equal(utcOffset('2026-11-14T14:00', 'Asia/Kolkata'), 'UTC+5:30')
  assert.equal(zoneLabel('2027-01-01T09:00', 'Europe/Rome', 1), 'Europe/Rome (UTC+1)')
  // EFA：2 月 1 日 23:59 太平洋标准时间 = 北京时间 2 月 2 日 15:59
  assert.equal(display('2027-02-01T23:59', 'America/Los_Angeles', true), '2027-02-02 15:59')
  // 北京时间跨日：AoE 当天 23:59 是北京时间次日 19:59，按北京日期分到次日
  const [node] = timeline(fixture())
  assert.equal(startDay(node), '2027-01-01')
})

test('countdown, the next 30 days and twelve months, in Beijing time', () => {
  const data = fixture()
  data.rows[0].dates.push({ kind: 'abstract', when: '2027-03-01', status: 'estimate', basis: 'https://example.org/2026' })
  const nodes = timeline(data)
  const now = Date.parse('2026-12-30T12:00:00Z') // 北京时间 12-30 20:00
  const c = countdown(nodes[0], now)
  assert.deepEqual([c.days, c.hours, c.minutes, c.timed], [1, 23, 59, true]) // 到 2027-01-01 11:59 UTC
  // 只写日期的举办日按北京日历天数算，举办期间显示正在举办
  assert.equal(countdown(nodes[1], now).days, 19)
  assert.equal(countdown(nodes[1], Date.parse('2027-01-19T02:00:00Z')).ongoing, true)
  // 30 天内只列官方日期；按往年预计的不进倒计时
  assert.deepEqual(soon(nodes, now).map((r) => r.kind), ['paper', 'meeting'])
  assert.deepEqual(soon(nodes, Date.parse('2027-02-20T00:00:00Z')).map((r) => r.kind), [])
  // 截稿时刻一过就算过去，只写日期的过完北京时间这一天才算过去
  assert.equal(upcoming(nodes[0], Date.parse('2027-01-01T12:00:00Z')), false)
  assert.equal(upcoming(nodes[1], Date.parse('2027-01-20T15:00:00Z')), true)
  assert.equal(upcoming(nodes[1], Date.parse('2027-01-20T16:30:00Z')), false)
  assert.deepEqual(monthsFrom(Date.parse('2026-12-31T17:00:00Z'), 3), ['2027-01', '2027-02', '2027-03'])
  assert.equal(monthsFrom(Date.parse('2026-12-21T00:00:00Z')).length, 12)
  // 排序按北京时间：1 月 14 日 23:59 AoE（北京 1 月 15 日 19:59）排在只写日期的 1 月 15 日前面
  const order = timeline({ rows: [{ ...fixture().rows[0], dates: [{ kind: 'paper', when: '2027-01-15' }, { kind: 'abstract', when: '2027-01-14T23:59', zone: 'AoE' }, { kind: 'meeting', when: '2027-01-15T08:00', zone: 'Asia/Shanghai' }] }] })
  assert.deepEqual(order.map((r) => r.kind), ['meeting', 'abstract', 'paper'])
})

test('estimates stay out of the calendar; estimates need a basis and no clock time', () => {
  const data = fixture()
  data.rows[0].dates.push({ kind: 'abstract', when: '2027-03-01', status: 'estimate', basis: 'https://example.org/2026' })
  const ics = calendar(timeline(data), date)
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2)
  assert.ok(!ics.includes('c-2026-abstract'))
  data.rows[0].dates[2].basis = undefined
  assert.throws(() => timeline(data), /Check event/)
  data.rows[0].dates[2] = { kind: 'abstract', when: '2027-03-01T23:59', zone: 'AoE', status: 'estimate', basis: 'https://example.org/2026' }
  assert.throws(() => timeline(data), /Check event/)
  const field = fixture()
  field.rows[0].field = 'industry'
  assert.throws(() => timeline(field), /field/)
  const unchecked = fixture()
  unchecked.rows[0].checked = '2026-13-01'
  assert.throws(() => timeline(unchecked), /checked/)
})

test('the events data file: valid, checked, organizer sources, both languages', () => {
  const data = loadEvents()
  assert.ok(data.rows.length >= 45, 'about 50 events')
  const nodes = timeline(data)
  for (const e of data.rows) {
    assert.match(e.source, /^https:\/\//, e.id)
    assert.match(e.checked, /^\d{4}-\d{2}-\d{2}$/, e.id)
    assert.ok(e.title[0] && e.title[1], e.id)
    assert.ok(e.short, e.id)
  }
  for (const r of nodes) if (r.status === 'estimate') assert.match(r.basis, /^https:\/\//, r.id)
  // 收录三个领域、三种类型；不收产业峰会
  assert.deepEqual([...new Set(data.rows.map((e) => e.field))].sort(), ['aifin', 'cs', 'finance'])
  assert.deepEqual([...new Set(data.rows.map((e) => e.type))].sort(), ['competition', 'conference', 'workshop'])
  const ics = calendar(nodes, data.checked)
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, nodes.filter((r) => r.status === 'official').length)
})

test('events page text exists in both languages', () => {
  for (const code of ['zh', 'en']) {
    for (const key of ['events.title', 'events.yearTitle', 'events.laterTitle', 'events.allTitle', 'events.railCalTitle', 'events.switchNews', 'events.switchEvents', 'site.navEvents']) {
      assert.ok(MESSAGES[code][key], `${code} ${key}`)
    }
  }
})
