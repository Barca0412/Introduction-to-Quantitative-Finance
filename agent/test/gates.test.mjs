// The two gates in front of the heavy tools (gates.mjs): a few at a time, a short line, and none while memory is high.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { SignJWT, generateKeyPair, createLocalJWKSet, exportJWK } from 'jose'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createApp } from '../http.mjs'
import { createUsageLog, isEvent, BUSY } from '../usage.mjs'
import { createAuth, resourceOf } from '../auth.mjs'
import { createPoints, COSTS } from '../points.mjs'
import { createGates, gateConfig, isHeavy, collector, HEAVY, BusyError } from '../gates.mjs'
import { tools } from '../queries.mjs'
import { P, fixture } from './fixture.mjs'

const ISSUER = 'https://auth.example.test/oidc'
const key = await generateKeyPair('ES384')
const keySet = createLocalJWKSet({ keys: [{ ...(await exportJWK(key.publicKey)), kid: 'k1', alg: 'ES384' }] })
const sign = sub => new SignJWT({ client_id: 'test-client' }).setProtectedHeader({ alg: 'ES384', kid: 'k1' })
  .setIssuer(ISSUER).setAudience(resourceOf('/mcp')).setSubject(sub).setIssuedAt().setExpirationTime('1h').sign(key.privateKey)

// One heavy call that reads one dataset, so the calls reading at once are the calls running at once.
const HEAVY_CALL = '/api/v1/search_meetings?q=options'
const LIGHT_CALL = '/api/v1/get_paper?id=' + P.mining.id
const until = async (check, what) => {
  for (let i = 0; i < 400; i += 1) { if (await check()) return; await new Promise(r => setTimeout(r, 5)) }
  assert.fail('never happened: ' + what)
}

/**
 * The app with its data behind a door: while `hold()` is in force every read of a dataset waits,
 * so a call stays "running" as long as the test wants. `inside` counts the calls reading at once.
 */
async function start(t, { gates, signIn = false, grant = 100 } = {}) {
  const { get } = fixture()
  const door = { wait: null, open: () => {}, inside: 0, most: 0 }
  const hold = () => { door.wait = new Promise(done => { door.open = () => { door.wait = null; done() } }) }
  const source = Object.assign(async name => {
    door.inside += 1; door.most = Math.max(door.most, door.inside)
    try { if (door.wait) await door.wait; else await new Promise(r => setTimeout(r, 2)); return await get(name) } finally { door.inside -= 1 }
  }, get)
  const logDir = mkdtempSync(join(tmpdir(), 'radar-gates-log-'))
  const stateDir = mkdtempSync(join(tmpdir(), 'radar-gates-state-'))
  const usage = createUsageLog({ dir: logDir })
  const auth = signIn ? createAuth({ mode: 'required', issuer: ISSUER, stateDir }, { keySet }) : undefined
  const points = signIn ? createPoints({ stateDir, grant }) : null
  const server = http.createServer(createApp(source, { usage, perMinute: 10_000, ...(auth && { auth }), points, ...(gates && { gates }) }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { door.open(); server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port
  const json = async (path, init) => { const r = await fetch(base + path, init); return { status: r.status, headers: r.headers, body: await r.json() } }
  const logged = async () => {
    await usage.flush()
    return readdirSync(logDir).filter(f => f.startsWith('usage-')).flatMap(f => readFileSync(join(logDir, f), 'utf8').trim().split('\n').map(l => JSON.parse(l)))
  }
  const health = async () => (await json('/healthz')).body
  const ledger = () => JSON.parse(readFileSync(join(stateDir, 'points.json'), 'utf8'))
  return { base, json, logged, health, hold, door, points, ledger }
}

test('the heavy tools are one list; a whole conference year or program is heavy whichever tool lists it; a single paper is not', () => {
  for (const name of HEAVY) assert.ok(Object.hasOwn(tools, name), name + ' is a tool')
  for (const name of ['discover_papers', 'compare_papers', 'search_research', 'topic_overview', 'check_papers', 'search_journal_papers', 'search_meetings']) assert.equal(isHeavy(name, {}), true, name)
  assert.equal(isHeavy('search_papers', { venue: 'KDD', year: 2026 }), true, 'a whole conference year')
  assert.equal(isHeavy('search_papers', { q: 'llm' }), false)
  for (const name of ['get_paper', 'get_journal_paper', 'get_record', 'list_datasets', 'related_papers', 'report_gap', 'request_quota']) assert.equal(isHeavy(name, {}), false, name)
  assert.equal(isHeavy('search_papers', null), false, 'arguments that are not an object do not break the check')
  assert.equal(isHeavy('no_such_tool', {}), false)
})

test('the numbers come from the environment, with defaults; without FPR_MEMORY_GATE_MB there is no memory gate', () => {
  assert.deepEqual(gateConfig({}), { running: 16, queued: 100, waitMs: 10_000, memoryLimit: 0 })
  assert.deepEqual(gateConfig({ FPR_HEAVY_RUNNING: '2', FPR_HEAVY_QUEUE: '0', FPR_HEAVY_WAIT_MS: '500', FPR_MEMORY_GATE_MB: '420' }), { running: 2, queued: 0, waitMs: 500, memoryLimit: 420 * 1024 * 1024 })
  assert.deepEqual(gateConfig({ FPR_HEAVY_RUNNING: '0', FPR_HEAVY_QUEUE: 'many', FPR_MEMORY_GATE_MB: '' }), { running: 16, queued: 100, waitMs: 10_000, memoryLimit: 0 }, 'a value that makes no sense is the default')
  assert.equal(typeof collector(), 'function', 'a collection can be asked for without a start-up flag')
})

test('thirty heavy calls at once: never more than four run together, and all are answered', async t => {
  const app = await start(t, { gates: createGates({ running: 4, queued: 30 }) })
  const answers = await Promise.all(Array.from({ length: 30 }, () => app.json(HEAVY_CALL)))
  assert.deepEqual([...new Set(answers.map(a => a.status))], [200])
  assert.equal(app.door.most, 4, 'four at a time, not one and not thirty')
  const health = await app.health()
  assert.deepEqual([health.heavy.running, health.heavy.queued, health.heavy.max_running], [0, 0, 4])
  assert.ok((await app.logged()).every(r => r.tool !== BUSY))
})

test('light calls do not wait in the line of the heavy ones', async t => {
  const app = await start(t, { gates: createGates({ running: 1, queued: 0 }) })
  app.hold()
  const heavy = app.json(HEAVY_CALL)
  await until(async () => (await app.health()).heavy.running === 1, 'the heavy call runs')
  assert.equal((await app.json(HEAVY_CALL)).status, 503)
  // The door is shut for every read, so the light call is opened by hand: it got past the gate.
  const reading = app.door.inside
  const light = app.json(LIGHT_CALL)
  await until(() => app.door.inside > reading, 'the light call reads while the heavy one runs')
  app.door.open()
  assert.equal((await light).status, 200)
  assert.equal((await heavy).status, 200)
})

test('a full line refuses at once with 503 and Retry-After, in English and Chinese; a call that waits too long is refused too', async t => {
  const app = await start(t, { gates: createGates({ running: 1, queued: 2, waitMs: 150 }) })
  app.hold()
  const first = app.json(HEAVY_CALL)
  await until(async () => (await app.health()).heavy.running === 1, 'the first call runs')
  const waiting = [app.json(HEAVY_CALL), app.json(HEAVY_CALL)]
  await until(async () => (await app.health()).heavy.queued === 2, 'two are in line')
  const started = Date.now()
  const over = await app.json(HEAVY_CALL, { headers: { 'x-real-ip': '198.51.100.9', 'user-agent': 'test-agent/1.0' } })
  assert.ok(Date.now() - started < 100, 'told at once')
  assert.equal(over.status, 503)
  assert.equal(over.headers.get('retry-after'), '3')
  assert.match(over.body.error, /Try again in a few seconds/)
  assert.match(over.body.error, /请几秒后再试/)
  assert.match(over.body.error, /Nothing was charged/)
  // The two in line give up after waitMs; the one that runs is not disturbed.
  const late = await Promise.all(waiting)
  assert.deepEqual(late.map(a => a.status), [503, 503])
  app.door.open()
  assert.equal((await first).status, 200)
  const rows = await app.logged()
  const busy = rows.filter(r => r.tool === BUSY)
  assert.deepEqual(busy.map(r => r.reason).sort(), ['queue', 'wait', 'wait'])
  assert.ok(busy.every(r => r.ok === false && r.of === 'search_meetings' && r.via === 'api' && isEvent(r)), 'an event of its own, not a failed call')
  assert.deepEqual([busy.find(r => r.reason === 'queue').ip, busy.find(r => r.reason === 'queue').client], ['198.51.100.9', 'test-agent/1.0'])
  assert.deepEqual(rows.filter(r => r.tool === 'search_meetings').map(r => r.ok), [true], 'only the call that ran is logged as a call')
  const health = await app.health()
  assert.deepEqual(health.heavy.refused, { queue: 1, wait: 2, memory: 0, stopping: 0 })
  // And the gate is open again.
  assert.equal((await app.json(HEAVY_CALL)).status, 200)
})

test('a refused call is not charged and leaves nothing open in the ledger; the call that runs is charged as before', async t => {
  const app = await start(t, { signIn: true, gates: createGates({ running: 1, queued: 1, waitMs: 100 }) })
  const token = await sign('user_a')
  const headers = { authorization: 'Bearer ' + token }
  app.hold()
  const first = app.json(HEAVY_CALL, { headers })
  await until(async () => (await app.health()).heavy.running === 1, 'the first call runs')
  await until(async () => (await app.health()).points_pending === 1, 'and its price is taken')
  const inLine = app.json(HEAVY_CALL, { headers })
  await until(async () => (await app.health()).heavy.queued === 1, 'one in line')
  const refused = await app.json(HEAVY_CALL, { headers })
  assert.equal(refused.status, 503)
  assert.equal((await inLine).status, 503)
  assert.equal(await app.points.pending(), 1, 'only the call that runs is open')
  app.door.open()
  assert.equal((await first).status, 200)
  assert.equal((await app.points.balance('user_a')).balance, 100 - COSTS.search_meetings, 'one call paid, at the tool\'s price')
  assert.equal(await app.points.pending(), 0)
  assert.equal(app.ledger().pending, undefined)
  const busy = (await app.logged()).filter(r => r.tool === BUSY)
  assert.equal(busy.length, 2)
  assert.ok(busy.every(r => r.account === 'user_a' && r.points === undefined && r.req === undefined))
})

test('a caller that hangs up while in line is taken out of it, and is not logged as refused', async t => {
  const app = await start(t, { gates: createGates({ running: 1, queued: 5 }) })
  app.hold()
  const first = app.json(HEAVY_CALL)
  await until(async () => (await app.health()).heavy.running === 1, 'the first call runs')
  const leaving = new AbortController()
  const left = fetch(app.base + HEAVY_CALL, { signal: leaving.signal }).catch(error => error.name)
  const staying = app.json(HEAVY_CALL)
  await until(async () => (await app.health()).heavy.queued === 2, 'two in line')
  leaving.abort()
  assert.equal(await left, 'AbortError')
  await until(async () => (await app.health()).heavy.queued === 1, 'the one that left is out of the line')
  app.door.open()
  assert.deepEqual([(await first).status, (await staying).status], [200, 200])
  const rows = await app.logged()
  assert.equal(rows.filter(r => r.tool === BUSY).length, 0)
  assert.equal(rows.filter(r => r.tool === 'search_meetings').length, 2, 'the call that left never ran')
  assert.deepEqual((await app.health()).heavy.refused, { queue: 0, wait: 0, memory: 0, stopping: 0 })
})

test('above the memory line heavy calls are refused and light ones answered; once memory is back down heavy calls are taken again', async t => {
  const MB = 1024 * 1024
  let used = 100 * MB
  const app = await start(t, { signIn: true, gates: createGates({ memoryLimit: 400 * MB, memory: () => used }) })
  const headers = { authorization: 'Bearer ' + await sign('user_m') }
  assert.equal((await app.json(HEAVY_CALL, { headers })).status, 200)
  const before = (await app.points.balance('user_m')).balance
  used = 450 * MB
  const refused = await app.json(HEAVY_CALL, { headers })
  assert.equal(refused.status, 503)
  assert.equal(refused.headers.get('retry-after'), '5')
  assert.match(refused.body.error, /请几秒后再试/)
  assert.equal((await app.json('/api/v1/discover_papers?question=alpha+mining', { headers })).status, 503)
  assert.equal((await app.json(LIGHT_CALL, { headers })).status, 200, 'a single paper is still answered')
  assert.equal((await app.json('/api/v1/list_datasets', { headers })).status, 200)
  assert.equal((await app.points.balance('user_m')).balance, before - COSTS.get_paper - COSTS.list_datasets, 'only the two light calls were paid for')
  assert.equal(await app.points.pending(), 0)
  const health = await app.health()
  assert.deepEqual([health.memory.gate_mb, health.memory.used_mb, health.memory.peak_used_mb], [400, 450, 450])
  assert.ok(health.memory.rss_mb > 0 && health.memory.peak_rss_mb >= health.memory.rss_mb * 0.5 && health.memory.heap_used_mb > 0)
  assert.equal(health.heavy.refused.memory, 2)
  used = 390 * MB
  assert.equal((await app.json(HEAVY_CALL, { headers })).status, 200, 'taken again as soon as memory is below the line')
  assert.equal((await app.health()).memory.peak_used_mb, 450, 'the highest since the start stays')
  const busy = (await app.logged()).filter(r => r.tool === BUSY)
  assert.deepEqual(busy.map(r => [r.reason, r.of, r.ok]), [['memory', 'search_meetings', false], ['memory', 'discover_papers', false]])
})

test('memory that is only waiting to be collected does not shut the gate: it asks for a collection first, but not all the time', async () => {
  const MB = 1024 * 1024
  let used = 500 * MB, live = 200 * MB, collections = 0, clock = 0
  const gates = createGates({ memoryLimit: 400 * MB, memory: () => used, gc: () => { collections += 1; used = live }, gcEveryMs: 2000, now: () => clock })
  ;(await gates.enter())()
  assert.equal(collections, 1, 'garbage was collected and the call taken')
  // Really full: the collection does not help, and is not asked for again at every call.
  used = live = 500 * MB
  clock = 2500
  await assert.rejects(gates.enter(), error => error instanceof BusyError && error.reason === 'memory' && error.retryAfter === 5)
  await assert.rejects(gates.enter(), { reason: 'memory' })
  await assert.rejects(gates.enter(), { reason: 'memory' })
  assert.equal(collections, 2)
  // What held the memory is gone: the next look after the pause finds it and opens.
  live = 200 * MB
  clock = 5000
  ;(await gates.enter())()
  assert.equal(collections, 3)
  assert.equal(gates.state().refused.memory, 3)
  // Without a line there is no collection and no refusal.
  const open = createGates({ memory: () => 10_000 * MB, gc: () => assert.fail('no gate, no collection') })
  ;(await open.enter())()
})

test('a call whose turn comes while memory is above the line is refused instead of started', async () => {
  const MB = 1024 * 1024
  let used = 100 * MB
  const gates = createGates({ running: 1, queued: 3, memoryLimit: 400 * MB, memory: () => used })
  const release = await gates.enter()
  const second = gates.enter(), third = gates.enter()
  used = 450 * MB
  release()
  await assert.rejects(second, { reason: 'memory' })
  await assert.rejects(third, { reason: 'memory' })
  assert.deepEqual([gates.state().running, gates.state().queued], [0, 0])
  used = 100 * MB
  const again = await gates.enter()
  assert.equal(gates.state().running, 1)
  again(); again()
  assert.equal(gates.state().running, 0, 'a turn is given back once')
})

test('at the stop of the service the calls in line are told to come back, and the one that runs finishes', async () => {
  const gates = createGates({ running: 1, queued: 5 })
  const release = await gates.enter()
  const waiting = [gates.enter(), gates.enter()]
  gates.stop()
  for (const w of waiting) await assert.rejects(w, { reason: 'stopping', busy: true })
  await assert.rejects(gates.enter(), { reason: 'stopping' })
  release()
  assert.deepEqual([gates.state().running, gates.state().queued], [0, 0])
})

test('over MCP a refused heavy call is an error result that says to try again, not charged; light tools still answer', async t => {
  const MB = 1024 * 1024
  let used = 450 * MB
  const app = await start(t, { signIn: true, gates: createGates({ running: 1, queued: 0, memoryLimit: 400 * MB, memory: () => used }) })
  const token = await sign('user_b')
  const open = async path => {
    const client = new Client({ name: 'test-agent', version: '9.9.9' })
    await client.connect(new StreamableHTTPClientTransport(new URL(app.base + path), { requestInit: { headers: { authorization: 'Bearer ' + token } } }))
    return client
  }
  const client = await open('/mcp')
  const refused = await client.callTool({ name: 'discover_papers', arguments: { question: 'alpha mining with LLMs', keywords: ['alpha mining'] } })
  assert.equal(refused.isError, true)
  assert.match(refused.content[0].text, /Try again in a few seconds/)
  assert.match(refused.content[0].text, /请几秒后再试/)
  assert.equal(refused.structuredContent, undefined)
  const light = await client.callTool({ name: 'get_paper', arguments: { id: P.mining.id } })
  assert.equal(light.structuredContent.paper.id, P.mining.id)
  const after = (await client.callTool({ name: 'get_points', arguments: {} })).structuredContent.points.balance
  assert.equal(after, 99, 'the refused call cost nothing; the single paper cost 1')
  // Memory is back: the same call is taken. Then the line: one runs, the next is told to come back.
  used = 100 * MB
  assert.ok((await client.callTool({ name: 'discover_papers', arguments: { question: 'alpha mining with LLMs', keywords: ['alpha mining'] } })).structuredContent.items.length)
  app.hold()
  const running = client.callTool({ name: 'search_research', arguments: { q: 'llm' } })
  await until(async () => (await app.health()).heavy.running === 1, 'one heavy call runs')
  const quiet = await open('/mcp/private')
  const second = await quiet.callTool({ name: 'search_research', arguments: { q: 'llm' } })
  assert.equal(second.isError, true)
  assert.match(second.content[0].text, /服务正忙/)
  app.door.open()
  assert.equal((await running).isError, undefined)
  await client.close(); await quiet.close()
  assert.equal(await app.points.pending(), 0)
  const busy = (await app.logged()).filter(r => r.tool === BUSY)
  assert.deepEqual(busy.map(r => [r.via, r.reason, r.of, r.private === true]), [['mcp', 'memory', 'discover_papers', false], ['mcp', undefined, undefined, true]])
  assert.ok(!('account' in busy[1]), 'the private path keeps no account with the event either')
  assert.deepEqual(busy.map(r => r.ok), [false, false])
})

test('the service file keeps the four memory lines in order: gate, heap, MemoryHigh, MemoryMax', () => {
  const unit = readFileSync(new URL('../deploy/finpaperradar.service', import.meta.url), 'utf8')
  const mb = text => (/G$/.test(text) ? 1024 : 1) * parseFloat(text)
  const gate = Number(/^Environment=FPR_MEMORY_GATE_MB=(\d+)$/m.exec(unit)[1])
  const heap = Number(/^ExecStart=@NODE@ --max-old-space-size=(\d+) agent\/server\.mjs /m.exec(unit)[1])
  const high = mb(/^MemoryHigh=(\S+)$/m.exec(unit)[1]), max = mb(/^MemoryMax=(\S+)$/m.exec(unit)[1])
  assert.deepEqual([gate, heap, high, max], [420, 512, 850, 1024])
  assert.ok(gate < heap && heap < high && high < max)
  assert.ok(unit.indexOf('FPR_MEMORY_GATE_MB') < unit.indexOf('EnvironmentFile='), 'the administrator\'s file can change the gate')
})
