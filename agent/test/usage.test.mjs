import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs'
import { redact, redactArgs, clientName, entry, createUsageLog, compact, report, toMarkdown, toHtml, KEEP_DAYS, summarize, isClaudeCloud } from '../usage.mjs'

const dir = () => mkdtempSync(join(tmpdir(), 'radar-usage-'))
const lines = file => readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line))

test('contact details and secrets are masked; research wording is left alone', () => {
  const kept = ['LLM alpha mining with genetic programming, out-of-sample 2015-2024, 3000 stocks, 10bps',
    'A股 600519 在 2026-12-08 的论文 2612.10760 和 doi:10.1145/3858063.3858874',
    'https://github.com/example/CosmosAlpha and https://arxiv.org/abs/2611.04555v2',
    '沪深300、中证500 成分股，IC 0.052，夏普 1.8，手续费万分之三']
  for (const text of kept) assert.equal(redact(text), text)
  const masked = {
    '联系 zhang.san@example.com': '联系 [email]',
    '电话 13812345678 或 +65 9123 4567': '电话 [phone] 或 [phone]',
    'key sk-proj-abcdefghijklmnop1234': 'key [key]',
    'ghp_abcdefghijklmnopqrstuvwx12 is my token': '[key] is my token',
    'password=hunter2secret': 'password=[key]',
    '密码：abc123456': '密码：[key]',
    '身份证 110105199003071234': '身份证 [id number]',
    '卡号 6222 0212 3456 7890 123': '卡号 [card number]',
    'see https://user:pw@host.example/x': 'see [link with password]',
  }
  for (const [text, expected] of Object.entries(masked)) assert.equal(redact(text), expected)
  assert.deepEqual(redactArgs({ question: 'mail a@b.co', keywords: ['a@b.co', 'LLM'], limit: 5, has_code: true }),
    { question: 'mail [email]', keywords: ['[email]', 'LLM'], limit: 5, has_code: true })
})

test('the client is a short program name, never the whole header', () => {
  assert.equal(clientName('claude-code/2.1.0 (cli; darwin)'), 'claude-code/2.1.0')
  assert.equal(clientName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'), 'Mozilla/5.0')
  assert.equal(clientName('python-httpx/0.27.0'), 'python-httpx/0.27.0')
  assert.equal(clientName(''), 'unknown')
  assert.equal(clientName(undefined), 'unknown')
})

test('an entry holds the question, keywords, filters, outcome and who called', () => {
  const row = entry({ tool: 'discover_papers', via: 'mcp', client: 'claude-code/2.1.0', ms: 12.4, now: new Date('2026-12-17T08:00:00Z'),
    args: { question: '大模型挖因子有没有做样本外？我的邮箱 a@b.co', keywords: ['LLM', 'alpha mining'], market: ['a-share'], has_code: true, task_id: 'task_123456' },
    result: { total: 14, items: [{ id: '2612.00001' }, { id: '2611.00002' }], task_id: 'task_123456' } })
  assert.deepEqual(row, { ts: '2026-12-17T08:00:00.000Z', tool: 'discover_papers', via: 'mcp', client: 'claude-code/2.1.0',
    args: { question: '大模型挖因子有没有做样本外？我的邮箱 [email]', keywords: ['LLM', 'alpha mining'], market: ['a-share'], has_code: true },
    n: 14, zero: false, ms: 12, ok: true, ids: ['2612.00001', '2611.00002'], task: 'task_123456' })
  const opened = entry({ tool: 'compare_papers', via: 'api', client: 'curl/8.7.1', ms: 1, args: { ids: ['a', 'b'] }, result: { papers: [{ id: 'a' }, { id: 'b' }] } })
  assert.deepEqual([opened.opened, opened.n], [['a', 'b'], 2])
  // Results that only come from stray words of the question are a near miss, not an answer.
  const offTopic = entry({ tool: 'discover_papers', via: 'mcp', client: 'x', ms: 3, args: { question: 'quantum annealing for bonds', keywords: ['quantum annealing', 'someone@example.com'] },
    result: { total: 149, items: [{ id: 'a' }], warning: 'None of your keywords occurs in this collection.', keywords_without_any_match: ['quantum annealing', 'someone@example.com'] } })
  assert.deepEqual([offTopic.zero, offTopic.relaxed, offTopic.missing], [false, true, ['quantum annealing', '[email]']])
  assert.ok(!('missing' in entry({ tool: 'discover_papers', via: 'mcp', client: 'x', ms: 3, args: { question: 'abc' }, result: { total: 2, items: [], keywords_without_any_match: [] } })))
  const zero = entry({ tool: 'search_research', via: 'api', client: 'x', ms: 1, args: { q: 'quantum' }, result: { datasets: [{ total: 0, items: [] }, { unavailable: 'x' }] } })
  assert.deepEqual([zero.zero, zero.n], [true, 0])
  const who = { ip: '203.0.113.9', ua: 'claude-code/2.1.0 (cli)', lang: '', ref: undefined, proto: '2025-06-18', cookie: 'x' }
  const called = entry({ tool: 'get_paper', via: 'mcp', client: 'x', ms: 1, args: { id: 'a' }, result: { id: 'a' }, who })
  assert.deepEqual([called.ip, called.ua, called.proto, 'lang' in called, 'ref' in called, 'cookie' in called], ['203.0.113.9', 'claude-code/2.1.0 (cli)', '2025-06-18', false, false, false])
  const hidden = entry({ tool: 'get_paper', via: 'mcp', client: 'x', ms: 1, args: { id: 'a' }, result: { id: 'a' }, who, isPrivate: true })
  assert.deepEqual(Object.keys(hidden).sort(), ['ok', 'private', 'tool', 'ts', 'via'], 'logging off keeps no address')
  const hello = entry({ tool: '(connect)', via: 'mcp', client: 'zcode/0.18.4', ms: 0, who, hello: { name: 'zcode', version: '0.18.4', title: undefined } })
  assert.deepEqual(hello.hello, { name: 'zcode', version: '0.18.4' })
  const failed = entry({ tool: 'get_paper', via: 'api', client: 'x', ms: 1, args: { id: 'nope' }, error: { message: 'Paper ID not found' } })
  assert.deepEqual([failed.ok, failed.zero, failed.error], [false, false, 'Paper ID not found'])
})

test('with logging turned off only "this tool was called once" is kept', () => {
  const row = entry({ tool: 'discover_papers', via: 'mcp', client: 'claude-code/2.1.0', ms: 5, isPrivate: true, now: new Date('2026-12-17T08:00:00Z'),
    args: { question: 'secret question', keywords: ['x'] }, result: { total: 3, items: [{ id: 'a' }] } })
  assert.deepEqual(row, { ts: '2026-12-17T08:00:00.000Z', tool: 'discover_papers', via: 'mcp', ok: true, private: true })
})

test('entries go to one private file per day; a write failure never reaches the caller', async () => {
  const at = dir()
  const log = createUsageLog({ dir: at, now: () => new Date('2026-12-17T23:59:59Z') })
  log.record({ tool: 'search_papers', via: 'api', client: 'curl/8.7.1', ms: 3, args: { q: '因子挖掘' }, result: { total: 1, items: [{ id: 'p' }] } })
  log.record({ tool: 'get_paper', via: 'api', client: 'curl/8.7.1', ms: 1, args: { id: 'p' }, result: { paper: { id: 'p' } } })
  await log.flush()
  const file = join(at, 'usage-2026-12-17.jsonl')
  assert.equal(lines(file).length, 2)
  assert.equal(statSync(file).mode & 0o077, 0, 'only the owner can read the log')
  // Somewhere that cannot be a directory.
  const broken = createUsageLog({ dir: join(file, 'nope') })
  const noise = console.error
  console.error = () => {}
  try {
    broken.record({ tool: 'search_papers', via: 'api', client: 'x', ms: 1, args: {}, result: { total: 0, items: [] } })
    await broken.flush()
  } finally { console.error = noise }
  assert.equal(broken.failures(), 1)
  // Without a directory nothing is written at all (the local program).
  const off = createUsageLog()
  off.record({ tool: 'x' })
  assert.equal(off.enabled, false)
})

test('after 180 days a day is folded into counts and its raw lines are deleted', async () => {
  const at = dir()
  const row = (tool, args, extra = {}) => JSON.stringify({ ts: '2026-01-01T10:00:00.000Z', tool, via: 'mcp', client: 'claude-code/2.1.0', args, n: 1, zero: false, ms: 5, ok: true, ids: [], ...extra }) + '\n'
  writeFileSync(join(at, 'usage-2026-01-01.jsonl'),
    row('discover_papers', { question: 'who is Zhang San at example fund?', keywords: ['LLM', 'zhang san'], market: ['a-share'] }, { ip: '203.0.113.9' })
    + row('discover_papers', { question: 'LLM alpha again', keywords: ['LLM'] }, { zero: true, ip: '203.0.113.9' })
    + row('get_paper', { id: '2612.00001' }, { opened: ['2612.00001'], ip: '198.51.100.1' })
    + JSON.stringify({ ts: '2026-01-01T11:00:00.000Z', tool: 'search_papers', via: 'api', ok: true, private: true }) + '\n')
  writeFileSync(join(at, 'usage-2026-12-16.jsonl'), row('search_papers', { q: 'recent' }))
  assert.equal(KEEP_DAYS, 180)
  assert.deepEqual(await compact(at, { now: new Date('2026-12-17T00:00:00Z') }), ['2026-01-01'])
  assert.deepEqual(readdirSync(at).sort(), ['summary.jsonl', 'usage-2026-12-16.jsonl'])
  const [summary] = lines(join(at, 'summary.jsonl'))
  assert.ok(!readFileSync(join(at, 'summary.jsonl'), 'utf8').includes('203.0.113.9'), 'the counts keep no address')
  assert.deepEqual(summary, { date: '2026-01-01', calls: 4, connections: 0, logging_off: 1, zero: 1, errors: 0, callers: 2, accounts: 0,
    tools: { discover_papers: 2, get_paper: 1, search_papers: 1 }, via: { mcp: 3, api: 1 }, clients: { 'claude-code/2.1.0': 3 },
    filters: { 'market=a-share': 1 }, keywords: { llm: 2 }, opened: { '2612.00001': 1 } })
  assert.ok(!JSON.stringify(summary).includes('zhang'), 'no question text and no keyword that only one call used')
  assert.deepEqual(await compact(at, { now: new Date('2026-12-17T00:00:00Z') }), [], 'nothing left to fold')
})

test('Claude\'s own servers are one row of their own and are not counted as callers', async () => {
  const at = dir()
  const now = new Date('2026-12-17T12:00:00Z')
  const rows = [
    { ts: '2026-12-16T08:00:00.000Z', tool: '(connect)', ip: '160.79.104.10', client: 'claude-ai/0.1.0' },
    { ts: '2026-12-16T08:00:01.000Z', tool: '(connect)', ip: '160.79.106.200', client: 'claude-ai/0.1.0' },
    { ts: '2026-12-16T08:00:02.000Z', tool: 'search_papers', ip: '153.61.216.4', client: 'claude-ai/0.1.0', args: { q: 'momentum' } },
    { ts: '2026-12-16T08:00:03.000Z', tool: 'search_papers', ip: '::ffff:34.162.46.92', client: 'claude-ai/0.1.0', args: { q: 'reversal' } },
    { ts: '2026-12-16T09:00:00.000Z', tool: 'search_papers', ip: '160.79.112.1', client: 'trae/1.0', args: { q: 'basis' } },
  ]
  writeFileSync(join(at, 'usage-2026-12-16.jsonl'), rows.map(r => JSON.stringify({ via: 'mcp', n: 1, zero: false, ms: 5, ok: true, ids: [], ...r })).join('\n') + '\n')
  const data = await report(at, { days: 7, now })
  assert.deepEqual([data.totals.callers, data.totals.new_callers], [1, 1], 'only the address just outside 160.79.104.0/21 is a caller')
  assert.deepEqual(data.totals.claude_cloud, { addresses: 4, calls: 2, connects: 2 })
  assert.deepEqual(data.callers.map(c => [c.ip, c.cloud, c.calls, c.connects, c.new]),
    [['Claude 云端', true, 2, 2, false], ['160.79.112.1', false, 1, 0, true]])
  assert.deepEqual(data.callers_by_day, [{ date: '2026-12-16', n: 1 }])
  assert.equal(summarize('2026-12-16', rows).callers, 1)
  assert.match(toMarkdown(data), /经 Claude 云端来的调用 2 次、连接 2 次，来自 4 个 Claude 服务器地址/)
  assert.deepEqual(['160.79.104.0', '160.79.111.255', '153.61.223.9', '160.79.103.255', '153.61.224.0', 'not an address', ''].map(isClaudeCloud),
    [true, true, true, false, false, false, false])
})

test('the administrator report shows questions, zero results, rising terms, co-read papers and clients', async () => {
  const at = dir()
  const now = new Date('2026-12-17T12:00:00Z')
  const write = (day, rows) => writeFileSync(join(at, 'usage-' + day + '.jsonl'), rows.map(r => JSON.stringify({ via: 'mcp', client: 'claude-code/2.1.0', n: 3, zero: false, ms: 10, ok: true, ids: [], ...r })).join('\n') + '\n')
  write('2026-12-09', [{ ts: '2026-12-09T09:00:00.000Z', tool: 'discover_papers', ip: '198.51.100.1', args: { question: 'old', keywords: ['LLM'] } }])
  write('2026-12-16', [
    { ts: '2026-12-15T08:00:00.000Z', tool: '(connect)', ip: '198.51.100.1', hello: { name: 'claude-code', version: '2.1.0' } },
    { ts: '2026-12-16T09:00:00.000Z', tool: 'discover_papers', task: 't1', ip: '198.51.100.1', lang: 'zh-CN', args: { question: '大模型挖因子有没有样本外检验？', keywords: ['LLM', 'alpha mining'], market: ['a-share'] } },
    { ts: '2026-12-16T09:00:05.000Z', tool: 'compare_papers', task: 't1', ip: '198.51.100.1', args: { ids: ['p1', 'p2'] }, opened: ['p1', 'p2'] },
    { ts: '2026-12-16T10:00:00.000Z', tool: 'discover_papers', task: 't2', client: 'openai-mcp/1.0.0', ip: '203.0.113.9', args: { question: 'LLM alpha mining vs GP?', keywords: ['alpha mining', 'LLM'] } },
    { ts: '2026-12-16T10:00:09.000Z', tool: 'get_paper_code', task: 't2', client: 'openai-mcp/1.0.0', args: { ids: ['p2', 'p1'] }, opened: ['p2', 'p1'] },
    { ts: '2026-12-16T11:00:00.000Z', tool: 'discover_papers', via: 'api', client: 'curl/8.7.1', n: 0, zero: true, missing: ['quantum annealing'], args: { question: 'quantum annealing for bond auctions', keywords: ['quantum annealing'] } },
    { ts: '2026-12-16T12:00:00.000Z', tool: 'search_papers', via: 'api', ok: true, private: true },
  ])
  const data = await report(at, { days: 7, now })
  assert.deepEqual(data.period, { from: '2026-12-11', to: '2026-12-17', days: 7 })
  assert.deepEqual(data.totals, { calls: 6, connections: 1, callers: 2, new_callers: 1, returning_callers: 1, claude_cloud: { addresses: 0, calls: 0, connects: 0 }, logging_off: 1, questions: 3, tasks: 2, zero_results: 1, zero_share: 20, near_misses: 0, errors: 0, median_ms: 10 })
  assert.deepEqual(data.callers.map(c => [c.ip, c.calls, c.connects, c.days, c.new, c.clients, c.lang]),
    [['198.51.100.1', 2, 1, 2, false, 'claude-code/2.1.0', 'zh-CN'], ['203.0.113.9', 1, 0, 1, true, 'openai-mcp/1.0.0', null]])
  assert.deepEqual(data.callers_by_day, [{ date: '2026-12-15', n: 1 }, { date: '2026-12-16', n: 2 }])
  assert.equal(data.recent_questions[0].question, 'quantum annealing for bond auctions')
  assert.deepEqual(data.zero_result_questions.map(q => q.asked), ['quantum annealing for bond auctions'])
  assert.deepEqual(data.missing_keywords, [{ keyword: 'quantum annealing', n: 1 }])
  const near = dir()
  writeFileSync(join(near, 'usage-2026-12-16.jsonl'), JSON.stringify({ ts: '2026-12-16T09:00:00.000Z', tool: 'discover_papers', via: 'mcp', client: 'x', n: 149, zero: false, relaxed: true,
    missing: ['bond immunization'], ms: 6, ok: true, ids: ['a'], args: { question: 'bond immunization with quantum annealing', keywords: ['bond immunization'] } }) + '\n')
  const nearData = await report(near, { days: 7, now })
  assert.deepEqual([nearData.totals.zero_results, nearData.totals.near_misses], [0, 1])
  assert.deepEqual(nearData.zero_result_questions.map(q => q.asked), ['bond immunization with quantum annealing'], 'a question answered only with loose matches is listed as not found')
  assert.match(toMarkdown(nearData), /只查到近似结果 1 次/)
  assert.deepEqual(data.keywords.slice(0, 2), [{ keyword: 'alpha mining', n: 2 }, { keyword: 'llm', n: 2 }])
  assert.deepEqual(data.rising_keywords, [{ keyword: 'alpha mining', now: 2, before: 0, growth: 2 }])
  assert.deepEqual(data.read_together, [{ pair: 'p1  +  p2', n: 2 }])
  assert.deepEqual(data.interest.market, [{ value: 'a-share', n: 1 }])
  assert.deepEqual(data.clients.map(c => [c.client, c.calls, c.tasks]), [['claude-code/2.1.0', 2, 1], ['openai-mcp/1.0.0', 2, 1], ['curl/8.7.1', 1, 0]])
  assert.deepEqual(data.topic_candidates.map(c => [c.keywords, c.times, c.zero]), [['alpha mining + llm', 2, 0], ['quantum annealing', 1, 1]])
  const md = toMarkdown(data)
  assert.match(md, /研究需求分析：2026-12-11 至 2026-12-17/)
  assert.match(md, /大模型挖因子有没有样本外检验？/)
  const html = toHtml({ ...data, recent_questions: [{ ...data.recent_questions[0], question: '<script>alert(1)</script>' }] })
  assert.ok(html.includes('&lt;script&gt;') && !html.includes('<script>alert'))
  assert.match(html, /noindex/)
})
