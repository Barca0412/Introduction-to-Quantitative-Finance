import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createApp, queryOf, decodeText } from '../http.mjs'
import { createUsageLog } from '../usage.mjs'
import { query, tools as TOOLS } from '../queries.mjs'
import { P, fixture } from './fixture.mjs'

/** The app on a free local port, with a usage log in a fresh directory. */
async function start(t, options = {}) {
  const { get } = fixture()
  const logDir = mkdtempSync(join(tmpdir(), 'radar-http-'))
  const usage = createUsageLog({ dir: logDir })
  const server = http.createServer(createApp(get, { usage, ...options }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const base = 'http://127.0.0.1:' + server.address().port
  const logged = async () => {
    await usage.flush()
    return readdirSync(logDir).filter(f => f.startsWith('usage-')).flatMap(f => readFileSync(join(logDir, f), 'utf8').trim().split('\n').map(l => JSON.parse(l)))
  }
  return { base, get, logDir, logged, json: async (path, init) => { const r = await fetch(base + path, init); return { status: r.status, headers: r.headers, body: await r.json() } } }
}

test('the REST interface answers like the tool itself, from a query string or a JSON body', async t => {
  const { json, get } = await start(t)
  const viaGet = await json('/api/v1/discover_papers?question=LLM+alpha+mining&keywords=LLM,alpha+mining&has_code=true&limit=3&task_id=task_123456')
  assert.equal(viaGet.status, 200)
  const direct = await query(get, 'discover_papers', { question: 'LLM alpha mining', keywords: ['LLM', 'alpha mining'], has_code: true, limit: 3, task_id: 'task_123456' })
  assert.deepEqual(viaGet.body, JSON.parse(JSON.stringify(direct)))
  const viaPost = await json('/api/v1/discover_papers', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'LLM alpha mining', keywords: ['LLM', 'alpha mining'], has_code: true, limit: 3, task_id: 'task_123456' }) })
  assert.deepEqual(viaPost.body, viaGet.body)
  assert.equal(viaGet.headers.get('access-control-allow-origin'), '*')
  assert.equal(viaGet.headers.get('cache-control'), 'no-store')
  assert.equal((await json('/api/v1/get_paper?id=' + P.mining.id)).body.paper.id, P.mining.id)
  assert.equal((await json('/api/v1/compare_papers?ids=' + P.mining.id + ',' + P.genetic.id)).body.papers.length, 2)
})

test('wrong input gets a sentence a model can act on, not a stack trace', async t => {
  const { json } = await start(t)
  const cases = {
    '/api/v1/nope': [404, /Unknown tool/],
    '/api/v1/discover_papers': [400, /question/],
    '/api/v1/discover_papers?question=abc&limit=0': [400, /limit/],
    '/api/v1/discover_papers?question=abc&surprise=1': [400, /surprise/],
    '/api/v1/get_paper?id=nope': [404, /not found/],
    ['/api/v1/discover_papers?question=' + 'x'.repeat(4001)]: [400, /4000/],
    '/elsewhere': [404, /Not found/],
  }
  for (const [path, [status, text]] of Object.entries(cases)) {
    const got = await json(path)
    assert.equal(got.status, status, path)
    assert.match(got.body.error, text, path)
    assert.ok(!/\bat \w+ \(|node_modules/.test(got.body.error))
  }
  const notJson = await json('/api/v1/search_papers', { method: 'POST', body: '{oops' })
  assert.deepEqual([notJson.status, notJson.body.error], [400, 'The request body is not valid JSON'])
  const huge = await json('/api/v1/search_papers', { method: 'POST', body: JSON.stringify({ q: 'x'.repeat(70_000) }) })
  assert.equal(huge.status, 413)
  assert.equal((await json('/api/v1/search_papers', { method: 'DELETE' })).status, 405)
})

test('the index and the OpenAPI description list every tool and say what is recorded', async t => {
  const { json } = await start(t)
  const index = (await json('/api/v1/')).body
  assert.equal(index.tools.length, Object.keys(TOOLS).length)
  assert.equal(index.mcp.url, 'https://quant.hfthnu.com/mcp')
  assert.match(index.privacy, /180 days/)
  assert.match(index.privacy, /name and account are not kept/i)
  assert.ok(!/your address/i.test(index.privacy))
  const api = (await json('/api/v1/openapi.json')).body
  assert.equal(api.openapi, '3.1.0')
  assert.equal(Object.keys(api.paths).length, Object.keys(TOOLS).length)
  const discover = api.paths['/api/v1/discover_papers']
  assert.deepEqual(discover.get.parameters.find(p => p.name === 'question').required, true)
  assert.deepEqual(discover.get.parameters.find(p => p.name === 'keywords').explode, false)
  assert.equal(discover.post.requestBody.content['application/json'].schema.properties.question.maxLength, 4000)
  assert.match(api.info.description, /log=off/)
})

test('Chinese sent as GBK by a Windows program is read as Chinese, not question marks', async t => {
  const { json, logged } = await start(t)
  const zeshi = Buffer.from('d4f1cab1', 'hex') // 择时 in GBK
  await json('/api/v1/search_papers?q=%D4%F1%CA%B1')
  await json('/api/v1/discover_papers', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: Buffer.concat([Buffer.from('{"question":"'), zeshi, Buffer.from('","keywords":["'), zeshi, Buffer.from('"]}')]) })
  const rows = await logged()
  assert.deepEqual([rows[0].args.q, rows[1].args.question, rows[1].args.keywords], ['择时', '择时', ['择时']])
  // UTF-8, escaped or not, is left alone; + is a space; a byte the client did not escape is still read.
  assert.equal(queryOf('/x?q=%E6%8B%A9%E6%97%B6+%E5%9B%A0%E5%AD%90').get('q'), '择时 因子')
  assert.equal(queryOf('/x?q=' + zeshi.toString('latin1')).get('q'), '择时')
  assert.equal(queryOf('/x?q=' + Buffer.from('择时').toString('latin1')).get('q'), '择时')
  assert.deepEqual([...queryOf('/x?a=1&&b&c=%ZZ')], [['a', '1'], ['b', ''], ['c', '%ZZ']])
  assert.equal(decodeText(Buffer.from('momentum')), 'momentum')
})

test('a call is logged with the question, the address and the client headers; log=off keeps the count only', async t => {
  const { json, logged, logDir } = await start(t)
  await json('/api/v1/discover_papers?question=' + encodeURIComponent('因子挖掘有代码吗？联系 me@example.com') + '&keywords=alpha+mining',
    { headers: { 'user-agent': 'claude-code/2.1.0 (cli)', 'x-real-ip': '203.0.113.9', 'x-forwarded-for': '198.51.100.1', 'accept-language': 'zh-CN,zh;q=0.9', referer: 'https://quant.hfthnu.com/agent/' } })
  await json('/api/v1/get_paper?id=' + P.mining.id + '&log=off', { headers: { 'x-real-ip': '203.0.113.10' } })
  await json('/api/v1/get_paper?id=' + P.genetic.id, { headers: { 'x-usage-log': 'off' } })
  const rows = await logged()
  assert.equal(rows.length, 3)
  assert.deepEqual([rows[0].tool, rows[0].via, rows[0].client, rows[0].args.question, rows[0].args.keywords],
    ['discover_papers', 'api', 'claude-code/2.1.0', '因子挖掘有代码吗？联系 [email]', ['alpha mining']])
  assert.ok(rows[0].task && rows[0].ids.includes(P.mining.id))
  assert.deepEqual(Object.keys(rows[1]).sort(), ['ok', 'private', 'tool', 'ts', 'via'])
  assert.deepEqual(Object.keys(rows[2]).sort(), ['ok', 'private', 'tool', 'ts', 'via'])
  const everything = readdirSync(logDir).map(f => readFileSync(join(logDir, f), 'utf8')).join('\n')
  assert.deepEqual([rows[0].ip, rows[0].ua, rows[0].lang, rows[0].ref], ['203.0.113.9', 'claude-code/2.1.0 (cli)', 'zh-CN,zh;q=0.9', 'https://quant.hfthnu.com/agent/'])
  // The address nginx vouches for, never the one a caller writes into X-Forwarded-For; none at all when logging is off.
  for (const secret of ['198.51.100.1', '203.0.113.10', '127.0.0.1', 'me@example.com', 'forwarded']) assert.ok(!everything.includes(secret), secret)
})

test('the log counts what each tool really returned: only an empty search is a zero result', async t => {
  const { json, logged } = await start(t)
  const calls = [
    ['list_datasets', '', n => n >= 1],
    ['search_research', '?q=alpha', n => n >= 1],
    ['search_papers', '?q=alpha', n => n >= 1],
    ['get_paper', '?id=' + P.mining.id, n => n === 1],
    ['aggregate_papers', '?group_by=method', n => n >= 1],
    ['related_papers', '?id=' + P.mining.id, n => n >= 1],
    ['get_paper_code', '?ids=' + P.mining.id, n => n === 1],
    ['topic_overview', '', n => n >= 1],
    ['topic_overview', '?topic=llm', n => n === 1],
    ['compare_papers', '?ids=' + P.mining.id + ',' + P.genetic.id, n => n === 2],
    ['whats_new', '?since=2026-12-01', n => n >= 1],
    ['discover_papers', '?question=LLM+alpha+mining&keywords=alpha+mining', n => n >= 1],
  ]
  for (const [tool, search] of calls) assert.equal((await json('/api/v1/' + tool + search)).status, 200, tool + search)
  assert.equal((await json('/api/v1/search_papers?q=zzzzqqq')).status, 200)
  assert.equal((await json('/api/v1/discover_papers?question=quantum+annealing+for+alpha&keywords=quantum+annealing')).status, 200)
  const rows = await logged()
  calls.forEach(([tool, search, enough], index) => {
    const row = rows[index]
    assert.equal(row.tool, tool)
    assert.ok(Number.isInteger(row.n) && enough(row.n), tool + search + ' logged n=' + row.n)
    assert.equal(row.zero, false, tool + search + ' is not a zero result')
  })
  const [empty, offTopic] = rows.slice(calls.length)
  assert.deepEqual([empty.n, empty.zero], [0, true])
  assert.deepEqual([offTopic.zero, offTopic.relaxed, offTopic.missing], [false, true, ['quantum annealing']], 'loose matches for a keyword the collection lacks are a near miss')
})

test('a real MCP client connects without signing in, and the private path leaves no content behind', async t => {
  const { base, logged } = await start(t)
  const open = async path => {
    const client = new Client({ name: 'test-agent', version: '9.9.9' })
    await client.connect(new StreamableHTTPClientTransport(new URL(base + path)))
    return client
  }
  const client = await open('/mcp')
  assert.match(client.getInstructions(), /keeps the question, keywords and filters/)
  const { tools } = await client.listTools()
  assert.equal(tools.length, Object.keys(TOOLS).length)
  assert.ok(tools.every(tool => (tool.name === 'request_quota' ? !tool.annotations.readOnlyHint : tool.annotations.readOnlyHint) && !tool.annotations.destructiveHint))
  const found = await client.callTool({ name: 'discover_papers', arguments: { question: '强化学习做交易执行，考虑交易成本', keywords: ['强化学习', '交易成本'] } })
  assert.equal(found.structuredContent.items[0].id, P.execution.id)
  const missing = await client.callTool({ name: 'get_paper', arguments: { id: 'nope', task_id: found.structuredContent.task_id } })
  assert.equal(missing.isError, true)
  assert.match(missing.content[0].text, /not found/)
  await client.close()

  const quiet = await open('/mcp/private')
  assert.ok(!/keeps the question/.test(quiet.getInstructions()))
  await quiet.callTool({ name: 'discover_papers', arguments: { question: 'a private question about alpha mining', keywords: ['alpha mining'] } })
  await quiet.close()

  const rows = await logged()
  assert.deepEqual(rows.map(r => [r.tool, r.private === true]), [['(connect)', false], ['discover_papers', false], ['get_paper', false], ['(connect)', true], ['discover_papers', true]])
  assert.equal(rows[0].client, 'test-agent/9.9.9')
  assert.equal(rows[2].task, rows[1].task, 'calls of one research task share its id')
  assert.deepEqual([rows[2].ok, rows[2].opened], [false, ['nope']])
  assert.ok(!JSON.stringify(rows).includes('private question'))
})

test('the MCP path answers POST only, and other methods are told so', async t => {
  const { json, base } = await start(t)
  const got = await json('/mcp')
  assert.equal(got.status, 405)
  assert.equal(got.body.jsonrpc, '2.0')
  const preflight = await fetch(base + '/mcp', { method: 'OPTIONS', headers: { origin: 'https://example.org', 'access-control-request-method': 'POST' } })
  assert.equal(preflight.status, 204)
  assert.match(preflight.headers.get('access-control-allow-headers'), /Mcp-Protocol-Version/)
})

test('one caller cannot flood the service, and a foreign host name is refused', async t => {
  const limited = await start(t, { perMinute: 3 })
  const statuses = []
  for (let i = 0; i < 5; i += 1) statuses.push((await limited.json('/api/v1/list_datasets', { headers: { 'x-real-ip': '198.51.100.7' } })).status)
  assert.deepEqual(statuses, [200, 200, 200, 429, 429])
  const other = await limited.json('/api/v1/list_datasets', { headers: { 'x-real-ip': '198.51.100.8' } })
  assert.equal(other.status, 200, 'another caller is not affected')
  assert.equal((await limited.json('/healthz')).status, 200, 'health checks are not limited')
  const blocked = await limited.json('/api/v1/list_datasets', { headers: { 'x-real-ip': '198.51.100.7' } })
  assert.ok(Number(blocked.headers.get('retry-after')) > 0)

  const strict = await start(t, { allowedHosts: ['quant.hfthnu.com'] })
  assert.equal((await strict.json('/api/v1/')).status, 421)
  assert.equal((await strict.json('/healthz')).status, 200, 'the installer asks by address')
})

test('several messages in one MCP request count as that many, and more than ten are refused', async t => {
  const { json } = await start(t, { perMinute: 12 })
  const post = (n, ip) => json('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': ip },
    body: JSON.stringify(Array.from({ length: n }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'ping' }))) })
  const ten = await post(10, '198.51.100.30')
  assert.equal(ten.status, 200)
  assert.equal(ten.body.length, 10, 'ten messages are all answered')
  const again = await post(10, '198.51.100.30')
  assert.equal(again.status, 429, 'the second ten would make twenty of twelve a minute')
  assert.ok(Number(again.headers.get('retry-after')) > 0)
  const eleven = await post(11, '198.51.100.31')
  assert.equal(eleven.status, 400)
  assert.match(eleven.body.error.message, /at most 10 messages/)
  const single = await json('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': '198.51.100.31' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) })
  assert.equal(single.status, 200, 'the refused request did not use up the caller\'s allowance, and one message at a time works as before')
})

test('a broken data directory is reported as the service\'s problem and the cause stays in the server log', async t => {
  const { get } = fixture()
  const broken = Object.assign(async () => { throw new Error('Snapshot integrity check failed /var/secret/path') }, { extra: get.extra, names: get.names })
  const server = http.createServer(createApp(broken))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done) }))
  const noise = console.error
  console.error = () => {}
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/search_papers')
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { error: 'The data is temporarily unavailable. Try again shortly.' })
  } finally { console.error = noise }
})

test('health reports the datasets and whether the usage log is working', async t => {
  const { json } = await start(t)
  const { status, body } = await json('/healthz')
  assert.equal(status, 200)
  assert.deepEqual([body.ok, body.datasets, body.usage_log, body.usage_log_failures], [true, ['papers', 'meetings', 'reports'], true, 0])
})
