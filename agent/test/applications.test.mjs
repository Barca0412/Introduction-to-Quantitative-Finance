// Readers asking through their AI for more than a limit gives (request_quota).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { query, createRosterLimit, APPLY_HINT } from '../queries.mjs'
import { createApplications, temporaryGrants } from '../applications.mjs'

const reason = '写一篇 LLM 因子挖掘的综述，还要再列 15 个左右的会议和年份'
const ask = (get, account, args = {}, at) => query(get, 'request_quota', { what: 'roster_per_day', reason, purpose: 'review_or_paper', ...args }, { account, ...at })
const store = (now = () => new Date('2026-12-29T08:00:00Z'), file = '') => {
  const get = async () => { throw new Error('no data needed') }
  get.applications = createApplications({ now, file })
  return get
}

test('without an account the tool only says to sign in, and takes nothing', async () => {
  const get = store()
  const r = await ask(get, null)
  assert.equal(r.received, false)
  assert.match(r.note, /signed-in account/)
  assert.deepEqual(await get.applications.list(null), [])
})

test('the first application for a thing gives a little at once, a second does not; one waiting at a time; three a day', async () => {
  const get = store()
  const first = await ask(get, 'ann', { amount: 40 })
  assert.equal(first.received, true)
  assert.match(first.application.id, /^ap_[0-9a-f]{12}$/)
  assert.deepEqual(first.granted_now, { amount: 10, what: 'more whole-conference lists today' })
  assert.match(first.tell_user, /已当场多给 10 次整届列出/)
  assert.match(first.next, /2 working days/)
  // The same thing again while the first waits: no new one, its status instead.
  const again = await ask(get, 'ann')
  assert.equal(again.received, false)
  assert.equal(again.application.id, first.application.id)
  // Once it is decided, a new one may come, but gives nothing at once.
  await get.applications.decide(first.application.id, { status: 'declined', reply: '先用关键词搜索' })
  const later = await ask(get, 'ann')
  assert.equal(later.received, true)
  assert.equal(later.granted_now, null)
  // Points: its own first time.
  assert.equal((await ask(get, 'ann', { what: 'points' })).granted_now.amount, 200)
  // Three today already.
  const fourth = await ask(get, 'ann', { what: 'bulk_data', purpose: 'commercial' })
  assert.equal(fourth.received, false)
  assert.match(fourth.note, /3 applications today/)
  // Another account counts on its own; bulk data gives nothing at once and the platform writes back.
  const bulk = await ask(get, 'bo', { what: 'bulk_data', purpose: 'commercial' })
  assert.equal(bulk.granted_now, null)
  assert.match(bulk.tell_user, /平台会通过邮件和你联系/)
  assert.doesNotMatch(JSON.stringify(bulk), /站长/)
})

test('a reason is the user\'s own words, at least 20 characters', async () => {
  await assert.rejects(ask(store(), 'ann', { reason: '要更多' }))
  await assert.rejects(ask(store(), 'ann', { what: 'everything' }))
})

test('an approved limit holds for the account until its end date; today\'s temporary grant comes on top', async () => {
  let day = new Date('2026-12-29T08:00:00Z')
  const get = store(() => day)
  const limit = createRosterLimit({ perDay: 2, now: () => day })
  const apps = get.applications
  assert.equal(await apps.dailyLimit('ann', 'roster_per_day', 2), 2)
  const { application } = await apps.apply('ann', { what: 'roster_per_day', reason })
  assert.equal(await apps.dailyLimit('ann', 'roster_per_day', 2), 12, 'default 2 and 10 at once, today only')
  assert.equal(await limit.left('ann', apps), 12)
  day = new Date('2026-12-30T08:00:00Z')
  assert.equal(await apps.dailyLimit('ann', 'roster_per_day', 2), 2, 'the temporary grant was for that day')
  await apps.decide(application.id, { status: 'approved', amount: 50, until: '2027-01-31' })
  assert.equal(await apps.dailyLimit('ann', 'roster_per_day', 2), 50)
  assert.equal(await apps.dailyLimit('bo', 'roster_per_day', 2), 2)
  day = new Date('2027-02-01T08:00:00Z')
  assert.equal(await apps.dailyLimit('ann', 'roster_per_day', 2), 2, 'back to the default after the end date')
})

test('a limit reached or near says the user can apply, and applying lets the listing go on', async () => {
  const { fixture } = await import('./fixture.mjs')
  const { get } = fixture()
  get.applications = createApplications({ now: () => new Date('2026-12-29T08:00:00Z') })
  const rosterLimit = createRosterLimit({ perDay: 4, now: () => new Date('2026-12-29T08:00:00Z') })
  const list = () => query(get, 'search_papers', { venue: 'KDD', year: 2025 }, { account: 'ann', rosterLimit })
  assert.equal((await list()).can_apply, APPLY_HINT, '3 left: near the limit')
  for (let i = 0; i < 3; i++) await list()
  await assert.rejects(list(), error => error.message.includes('request_quota') && error.message.includes('先问用户为什么需要'))
  await query(get, 'request_quota', { what: 'roster_per_day', reason, purpose: 'review_or_paper' }, { account: 'ann', rosterLimit })
  assert.equal((await list()).lists_left_today, 9)
})

test('applications are kept in their file with the account\'s usage, and points granted are handed to the ledger once', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'apps-')), 'state', 'applications.json')
  const apps = createApplications({ file, now: () => new Date('2026-12-29T08:00:00Z') })
  await apps.apply('ann', { what: 'points', reason }, { usage: { signed_up: '2026-12-20', calls_7d: 310 } })
  const saved = JSON.parse(readFileSync(file, 'utf8')).applications[0]
  assert.deepEqual([saved.account, saved.status, saved.usage.calls_7d], ['ann', 'received', 310])
  assert.equal(await apps.pointsToAdd('ann'), 200)
  assert.equal(await apps.pointsToAdd('ann'), 0, 'handed over once')
  await apps.decide(saved.id, { status: 'approved', amount: 3000 })
  assert.equal(await apps.pointsToAdd('ann'), 3000)
  assert.equal((await apps.list('ann'))[0].account, undefined, 'the reader\'s own list has no account field')
  assert.deepEqual(temporaryGrants({ FINPAPERRADAR_TEMPORARY_GRANTS: 'points=500' }).points, 500)
  assert.throws(() => temporaryGrants({ FINPAPERRADAR_TEMPORARY_GRANTS: 'points=lots' }))
})
