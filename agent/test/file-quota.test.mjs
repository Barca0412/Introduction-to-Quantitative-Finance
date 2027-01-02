import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync } from 'node:fs'
import { SignJWT, createLocalJWKSet } from 'jose'
import { createApp } from '../http.mjs'
import { createUsageLog } from '../usage.mjs'
import { createAuth, SESSION_COOKIE, SESSION_AUDIENCE } from '../auth.mjs'
import * as accountNames from '../account.mjs'
import { createPoints } from '../points.mjs'
import { createFileQuota, parseRequest, quotaConfig, dayOf, QUOTA } from '../file-quota.mjs'
import { fixture } from './fixture.mjs'

const report = n => '/files/资料/卖方金工研报/券商/报告' + n + '.pdf'
const encoded = path => path.split('/').map(encodeURIComponent).join('/')

test('which files count, and as what', () => {
  assert.deepEqual(parseRequest(encoded(report(1))), { piece: report(1), download: false, pay: false })
  assert.deepEqual(parseRequest(encoded(report(1)) + '?download=1&pay=1'), { piece: report(1), download: true, pay: true })
  // Every notebook and script of one report's code is one piece; its README and data are open anyway.
  const code = '/files/资料/研报复现代码/因子构建/动量因子/'
  assert.equal(parseRequest(encoded(code + 'a.ipynb')).piece, code)
  assert.equal(parseRequest(encoded(code + 'src/b.py') + '?download=1').piece, code)
  assert.equal(parseRequest(encoded(code + 'README.md')).piece, null)
  // Not counted: arXiv copies, journal attachments, anything odd.
  for (const other of ['/files/arxiv/2601.00001.pdf', '/files/journals/sj/2026-05/3-replication.zip', '/files/资料/卖方金工研报/../x.pdf', '/files/%E0%A4%A']) {
    assert.equal(parseRequest(other).piece, null, other)
  }
  // nginx serves /files//x, /files/./x and /files/y/../x as /files/x: they are the same piece, not an uncounted one.
  for (const same of ['/files//资料/卖方金工研报/券商/报告1.pdf', '/files/./资料/卖方金工研报/券商/报告1.pdf', '/files/x/../资料/卖方金工研报/券商/报告1.pdf',
    '//files/资料//卖方金工研报/券商/./报告1.pdf', '/files/资料/卖方金工研报/券商/别的/../报告1.pdf']) {
    assert.equal(parseRequest(encoded(same)).piece, report(1), same)
    assert.equal(parseRequest(encoded(same) + '?download=1').download, true, same)
  }
  assert.equal(parseRequest(encoded('/files//资料/研报复现代码/因子构建/./动量因子/a.ipynb')).piece, code)
  assert.equal(parseRequest('/../files/' + encoded('资料/卖方金工研报/券商/报告1.pdf')).piece, null) // above the root: nginx answers 400
  assert.deepEqual(quotaConfig({}), { ...QUOTA })
  assert.deepEqual(quotaConfig({ FPR_FILES_FREE_PER_DAY: '3', FPR_FILES_COST: '0' }), { ...QUOTA, freePerDay: 3, cost: 0 })
  assert.throws(() => quotaConfig({ FPR_FILES_READ_PER_DAY: '-1' }), /whole number/)
  // The readers' day is Beijing's: 16:30 UTC is already the next day.
  assert.equal(dayOf(Date.parse('2026-12-31T16:30:00Z')), '2027-01-01')
})

test('downloads: five free, then five points once confirmed, at most thirty; reads never charged, at most a hundred', async () => {
  const points = createPoints({ grant: 1000 })
  const files = createFileQuota({ points })
  const down = (n, pay = false) => files.decide('a', encoded(report(n)) + '?download=1' + (pay ? '&pay=1' : ''))
  for (let n = 1; n <= 5; n++) assert.deepEqual(await down(n), { ok: true })
  assert.equal((await points.balance('a')).balance, 1000)
  // The sixth asks first; asked, it costs five points; again the same day costs nothing.
  assert.deepEqual(await down(6), { ok: false, reason: 'confirm' })
  assert.deepEqual(await down(6, true), { ok: true, charged: 5 })
  assert.deepEqual(await down(6), { ok: true })
  assert.deepEqual(await down(1), { ok: true })
  assert.equal((await points.balance('a')).balance, 995)
  // The reader asks for a downloaded file in parts: reading it is free and not counted again.
  assert.deepEqual(await files.decide('a', encoded(report(6))), { ok: true })
  for (let n = 7; n <= 30; n++) assert.equal((await down(n, true)).ok, true, 'download ' + n)
  assert.deepEqual(await down(31, true), { ok: false, reason: 'download_cap' })
  assert.equal((await points.balance('a')).balance, 1000 - 25 * 5)
  let view = await files.view('a', encoded(report(31)))
  assert.deepEqual([view.downloads, view.free_left, view.download_left, view.balance, view.file.download], [30, 0, 0, 875, 'download_cap'])
  // Reading: a hundred different ones, then no more today; one already read stays readable.
  for (let n = 101; n < 201; n++) assert.equal((await files.decide('a', encoded(report(n)))).ok, true)
  assert.deepEqual(await files.decide('a', encoded(report(201))), { ok: false, reason: 'read_cap' })
  assert.deepEqual(await files.decide('a', encoded(report(150))), { ok: true })
  view = await files.view('a', encoded(report(201)))
  assert.deepEqual([view.reads, view.read_left, view.file.read], [100, 0, 'read_cap'])
  // Another account has its own day; files that are not counted pass.
  assert.deepEqual(await files.decide('b', encoded(report(1)) + '?download=1'), { ok: true })
  assert.deepEqual(await files.decide('a', '/files/journals/sj/x.zip?download=1'), { ok: true })
})

test('without enough points the confirmed download is refused and nothing is taken', async () => {
  const points = createPoints({ grant: 3 })
  const files = createFileQuota({ points, config: { ...QUOTA, freePerDay: 0 } })
  assert.equal((await files.view('a', encoded(report(1)))).file.download, 'no_points')
  assert.deepEqual(await files.decide('a', encoded(report(1)) + '?download=1&pay=1'), { ok: false, reason: 'no_points' })
  assert.equal((await files.view('a')).downloads, 0)
  assert.equal((await points.balance('a')).balance, 3)
})

test('without points every download up to the daily most is free', async () => {
  const files = createFileQuota({ points: null })
  for (let n = 1; n <= 30; n++) assert.deepEqual(await files.decide('a', encoded(report(n)) + '?download=1'), { ok: true })
  assert.deepEqual(await files.decide('a', encoded(report(31)) + '?download=1'), { ok: false, reason: 'download_cap' })
  const view = await files.view('a')
  assert.deepEqual([view.points, view.cost, view.free_per_day, view.free_left], [false, 0, 30, 0])
})

test('the counts survive a restart and start again on the next Beijing day', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'radar-files-'))
  let clock = Date.parse('2026-12-31T03:00:00Z')
  const first = createFileQuota({ stateDir, now: () => clock })
  await first.decide('a', encoded(report(1)) + '?download=1')
  await first.decide('a', encoded(report(2)))
  await first.flush()
  assert.equal(JSON.parse(readFileSync(join(stateDir, 'file-quota.json'), 'utf8')).day, '2026-12-31')
  const again = createFileQuota({ stateDir, now: () => clock })
  assert.deepEqual([(await again.view('a')).downloads, (await again.view('a')).reads], [1, 1])
  clock = Date.parse('2026-12-31T16:01:00Z') // 00:01 in Beijing
  assert.deepEqual([(await again.view('a')).downloads, (await again.view('a')).reads], [0, 0])
  await again.flush()
})

test('/check counts through X-Original-URI, and the site can ask what is left', async t => {
  const { get } = fixture()
  const site = await accountNames.sessionKey('')
  const ACCOUNT_URL = 'https://site.example.test/account'
  const auth = createAuth({ mode: 'off', session: { jwks: 'unused', issuer: ACCOUNT_URL } }, { sessionKeySet: createLocalJWKSet(site.jwks) })
  const points = createPoints({ grant: 1000 })
  const files = createFileQuota({ points, config: { ...QUOTA, freePerDay: 1, readPerDay: 2 } })
  const server = http.createServer(createApp(get, { usage: createUsageLog(), auth, points, files }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port
  const cookie = SESSION_COOKIE + '=' + await new SignJWT({ sub: 'user_a' }).setProtectedHeader({ alg: 'ES256', kid: site.kid }).setIssuer(ACCOUNT_URL).setAudience(SESSION_AUDIENCE).setIssuedAt().setExpirationTime('1h').sign(site.privateKey)
  const check = async (uri, withCookie = true) => {
    const r = await fetch(base + '/check', { headers: { ...(withCookie && { cookie }), ...(uri && { 'x-original-uri': uri }) } })
    return [r.status, r.headers.get('x-files-limit')]
  }
  // Without the header, as before: signed in or not.
  assert.deepEqual(await check(''), [204, null])
  assert.deepEqual(await check(encoded(report(1)), false), [401, null])
  assert.deepEqual(await check(encoded(report(1)) + '?download=1'), [204, null])
  assert.deepEqual(await check(encoded(report(2)) + '?download=1'), [403, 'confirm'])
  assert.deepEqual(await check(encoded(report(2)) + '?download=1&pay=1'), [204, null])
  assert.deepEqual(await check(encoded(report(3))), [204, null])
  assert.deepEqual(await check(encoded(report(4))), [204, null])
  assert.deepEqual(await check(encoded(report(5))), [403, 'read_cap'])
  const ask = async (path, withCookie = true) => { const r = await fetch(base + path, { headers: { ...(withCookie && { cookie }) } }); return { status: r.status, body: await r.json() } }
  const quota = await ask('/api/v1/files/quota?f=' + encodeURIComponent(encoded(report(9)) + '?download=1'))
  assert.equal(quota.status, 200)
  assert.deepEqual([quota.body.downloads, quota.body.reads, quota.body.balance, quota.body.cost, quota.body.file.download, quota.body.file.read], [2, 2, 995, 5, 'confirm', 'read_cap'])
  assert.equal((await ask('/api/v1/files/quota', false)).status, 401)
  // The admin dashboard's view, asked on the server.
  assert.deepEqual((await ask('/files-quota/today')).body.accounts, { user_a: { downloads: 2, reads: 2 } })
  // A fault in the counting lets the reader through rather than locking everybody out.
  const broken = http.createServer(createApp(get, { usage: createUsageLog(), auth, files: { decide: async () => { throw new Error('disk full') } } }))
  await new Promise(done => broken.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { broken.closeAllConnections(); broken.close(done) }))
  const errors = []
  const original = console.error
  console.error = (...a) => errors.push(a.join(' '))
  try {
    const r = await fetch('http://127.0.0.1:' + broken.address().port + '/check', { headers: { cookie, 'x-original-uri': encoded(report(1)) } })
    assert.equal(r.status, 204)
  } finally { console.error = original }
  assert.match(errors.join('\n'), /file quota: .*disk full/)
})

test('two paid downloads arriving together with points for one: one is had, the other refused, nothing for free', async () => {
  const points = createPoints({ grant: 5 })
  const files = createFileQuota({ points, config: { ...QUOTA, freePerDay: 0 } })
  const answers = await Promise.all([1, 2].map(n => files.decide('a', encoded(report(n)) + '?download=1&pay=1')))
  assert.deepEqual(answers.sort((a, b) => Number(b.ok) - Number(a.ok)), [{ ok: true, charged: 5 }, { ok: false, reason: 'no_points' }])
  assert.equal((await points.balance('a')).balance, 0)
  // The refused one is not counted as downloaded: with points again it is charged like any other.
  assert.equal((await files.view('a')).downloads, 1)
})
