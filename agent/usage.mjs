// What the hosted endpoint remembers about a call, and nothing else.
//
// One JSON line per call in <dir>/usage-YYYY-MM-DD.jsonl (UTC day):
//   ts, tool, via (mcp | api), client, args (question, keywords and
//   filters, with contact details and secrets masked), n (results), zero, ms,
//   ok, ids (records returned), opened (records asked for by ID), task, and who:
//   ip, ua (the full User-Agent), lang, ref (Referer or Origin), proto (the MCP
//   protocol version); a client saying hello also leaves the name, version and
//   title it gives (hello).
// When the service asks callers to sign in (auth.mjs), a call also keeps the
// account it was made under: account (the login service's ID), cred (oauth |
// key), key (which personal key), client_id (the OAuth client, e.g. Claude Code's
// metadata URL). A few events are logged as rows of their own, never counted as
// calls: a client saying hello, a caller told to sign in, one slowed down for too
// many requests, a personal key made or revoked.
// Never written: names, the conversation, the answer the client finally gave.
// A caller that turned logging off leaves only "this tool was called once"
// (ts, tool, via, ok, private): no address and no account either.
// Raw lines are kept 180 days, then folded into counts in summary.jsonl, which
// keeps how many distinct callers there were but not who they were.
//
// The local program (stdio) never loads this module.
import { appendFile, mkdir, readdir, readFile, rm, writeFile, chmod } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { isEntry } from './entry.mjs'

export const KEEP_DAYS = 180

// Order matters: the more specific pattern first.
const MASKS = [
  ['[link with password]', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@[^\s]+/gi],
  ['[email]', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g],
  ['[key]', /\b(?:sk|pk|rk|ak)[-_][A-Za-z0-9_-]{16,}\b/g],
  ['[key]', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|hf_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|LTAI[0-9A-Za-z]{12,})\b/g],
  ['[key]', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
  ['[key]', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g],
  ['$1[key]', /(?<![A-Za-z0-9])((?:bearer|token|api[-_ ]?key|apikey|secret|password|passwd|pwd|密码|口令|密钥)\s*(?:is|为|是)?\s*[:=：]?\s*)[^\s,;，；。"']{6,}/gi],
  ['[id number]', /(?<![0-9])[1-9][0-9]{5}(?:18|19|20)[0-9]{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])[0-9]{3}[0-9Xx](?![0-9])/g],
  ['[card number]', /(?<![0-9.])(?:[0-9][ -]?){15,18}[0-9](?![0-9])/g],
  ['[phone]', /(?<![0-9.])(?:\+?86[- ]?)?1[3-9][0-9]{9}(?![0-9])/g],
  ['[phone]', /(?<![0-9A-Za-z.])\+[1-9][0-9]{0,3}[- ]?(?:[0-9][- ]?){6,13}[0-9](?![0-9])/g],
  ['[key]', /\b(?=[A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{40,}\b/g],
]

/** The same text with e-mail addresses, phone numbers, keys and ID numbers masked. */
export function redact(text) {
  let out = String(text)
  for (const [mask, pattern] of MASKS) out = out.replace(pattern, mask)
  return out
}

/** Arguments as they are kept: strings masked, nothing else touched. */
export function redactArgs(value) {
  if (typeof value === 'string') return redact(value)
  if (Array.isArray(value)) return value.map(redactArgs)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactArgs(v)]))
  return value
}

/** "claude-code/2.1.0 (cli)" -> "claude-code/2.1.0". A name, never the full header. */
export function clientName(userAgent) {
  const product = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,40}?(?:\/[A-Za-z0-9._-]{1,20})?(?=$|[\s;(,])/.exec(String(userAgent || '').trim())
  return product ? product[0].trim() : 'unknown'
}

/** A client saying hello. It is logged to see which programs connect; it is not a query. */
export const CONNECT = '(connect)'
/** A caller sent no sign-in (reason missing) or a wrong one (reason invalid) and got 401. */
export const AUTH_REQUIRED = '(auth-required)'
/** A caller got 429. */
export const RATE_LIMITED = '(rate-limited)'
/** At the start of the service: a call the service before it did not live to finish got its points back (points.mjs). */
export const POINTS_BACK = '(points-back)'
/** A heavy call was not taken because the service was busy or short of memory (gates.mjs): 503 on the URL
 * interface, an error result over MCP. `reason` says which (queue, wait, memory, stopping), `of` which tool. Nothing was charged. */
export const BUSY = '(busy)'
/** Rows that are events, not calls. */
export const EVENTS = new Set([CONNECT, AUTH_REQUIRED, RATE_LIMITED, POINTS_BACK, BUSY])
export const isEvent = row => EVENTS.has(row.tool)

const idsOf = value => (Array.isArray(value) ? value.map(item => item?.id).filter(id => typeof id === 'string') : [])

/** What one finished call looked like, ready to be written. */
export function entry({ tool, via, client, args = {}, result, error, ms, now = new Date(), isPrivate = false, meta, who, hello, account, reason, points, request, of }) {
  if (isPrivate) return { ts: now.toISOString(), tool, via, ok: !error, private: true }
  if (tool === POINTS_BACK) return { ts: now.toISOString(), tool, via, ok: true, ...(reason && { of: reason }), points_back: points.cost, req: request, ...accountFields(account) }
  if (EVENTS.has(tool) && tool !== CONNECT) {
    return { ts: now.toISOString(), tool, via, client, ok: tool !== AUTH_REQUIRED && tool !== RATE_LIMITED && tool !== BUSY, ...(reason && { reason }), ...(of && { of }), ...accountFields(account), ...whoFields(who) }
  }
  const { task_id: task, ...rest } = redactArgs(args)
  // How much came back, by the shape of the result: a search says `total`, a cross-dataset search
  // has one total per dataset, a list is as long as it is, and anything else is one record.
  const sets = Array.isArray(result?.datasets) ? result.datasets.filter(g => !g.unavailable) : null
  const grouped = sets?.some(g => typeof g.total === 'number')
  const list = [result?.items, result?.papers, result?.topics].find(Array.isArray)
  const items = list || (grouped ? sets.flatMap(g => g.items || []) : [])
  const total = tool === CONNECT ? 0
    : typeof result?.total === 'number' ? result.total
    : grouped ? sets.reduce((sum, g) => sum + (g.total || 0), 0)
    : list ? list.length
    : sets ? sets.length
    : 1
  const opened = [rest.id, ...(Array.isArray(rest.ids) ? rest.ids : [])].filter(id => typeof id === 'string')
  const missing = (Array.isArray(result?.keywords_without_any_match) ? result.keywords_without_any_match : []).map(k => redact(String(k))).slice(0, 12)
  return {
    ts: now.toISOString(), tool, via, client, args: rest,
    n: error ? 0 : total, zero: !error && total === 0 && tool !== CONNECT, ms: Math.round(ms), ok: !error,
    ...(error && { error: redact(error.message || String(error)).slice(0, 200) }),
    // "Found something" is not "found it": when matching had to be loosened, or none of the caller's
    // keywords occurs in the collection, the call counts as a near miss in the report.
    ...((result?.relaxed || result?.warning) && { relaxed: true }),
    ...(Number(rest.offset) >= BULK_OFFSET && { bulk: true }),
    ...(missing.length && { missing }),
    ids: idsOf(items).slice(0, 20), ...(opened.length && { opened }),
    ...((task || result?.task_id) && { task: task || result.task_id }),
    ...(meta?.length && { meta }),
    // Points taken for this call and what the account had left afterwards.
    ...(points && { points: points.cost, points_left: points.balance }),
    // The call's number in the ledger (random, made for this call): what the ledger and this log are matched by.
    ...(request && { req: request }),
    ...accountFields(account),
    ...whoFields(who),
    ...(hello && { hello: Object.fromEntries(Object.entries(hello).filter(([, v]) => v)) }),
  }
}

/** The account a call was made under, when the caller signed in. */
function accountFields(account) {
  if (!account?.account) return {}
  return Object.fromEntries(['account', 'cred', 'client_id'].filter(k => typeof account[k] === 'string' && account[k]).map(k => [k, account[k].slice(0, 200)]))
}

/** The caller fields kept as they came (address, headers), empty ones dropped. */
function whoFields(who) {
  if (!who) return {}
  return Object.fromEntries(['ip', 'ua', 'lang', 'ref', 'proto'].filter(k => typeof who[k] === 'string' && who[k]).map(k => [k, who[k]]))
}

const day = date => date.toISOString().slice(0, 10)
const fileOf = date => 'usage-' + day(date) + '.jsonl'

/**
 * Appends entries to the day's file. A failed write never fails the query: the
 * caller gets its answer and the error is counted.
 */
export function createUsageLog({ dir, now = () => new Date(), keepDays = KEEP_DAYS } = {}) {
  if (!dir) return { record() {}, flush: async () => {}, failures: () => 0, enabled: false }
  let ready = null
  let tail = Promise.resolve()
  let failed = 0
  let swept = ''
  const prepare = () => (ready ||= mkdir(dir, { recursive: true, mode: 0o700 }).catch(error => { ready = null; throw error }))
  return {
    enabled: true,
    record(fields) {
      const at = now()
      const line = JSON.stringify(entry({ ...fields, now: at })) + '\n'
      tail = tail.then(async () => {
        await prepare()
        await appendFile(join(dir, fileOf(at)), line, { mode: 0o600 })
        if (swept !== day(at)) { swept = day(at); await compact(dir, { now: at, keepDays }) }
      }).catch(error => { failed += 1; if (failed === 1) console.error('usage log: ' + error.message) })
    },
    flush: () => tail,
    failures: () => failed,
  }
}

async function readDay(dir, file) {
  const rows = []
  for (const line of (await readFile(join(dir, file), 'utf8')).split('\n')) {
    if (!line) continue
    try { rows.push(JSON.parse(line)) } catch { /* a torn line is skipped */ }
  }
  return rows
}

const bump = (map, key, by = 1) => map.set(key, (map.get(key) || 0) + by)
const top = (map, limit = 20, min = 1) => [...map].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, limit)
const FILTERS = ['market', 'task', 'method', 'domain', 'paper_type', 'source', 'status', 'has_code', 'dataset', 'topic', 'conference', 'group_by']
const keywordsOf = row => [...new Set([...(row.args?.keywords || []), ...(row.args?.q ? String(row.args.q).split(/\s+/) : [])].map(k => String(k).toLowerCase().trim()).filter(Boolean))]

// Claude's own servers: claude.ai connectors call from these, for every Claude user alike, so an
// address in them says nothing about who is asking. Outbound ranges from
// platform.claude.com/docs/en/api/ip-addresses (read 2026-12-24), plus the single addresses that
// page lists as phased out, for older lines.
const CLAUDE_RANGES = ['160.79.104.0/21', '153.61.208.0/20',
  '34.162.46.92/32', '34.162.102.82/32', '34.162.136.91/32', '34.162.142.92/32', '34.162.183.95/32'].map(cidr => {
  const [base, bits] = cidr.split('/')
  return [ipv4(base), bits === '0' ? 0 : (~0 << (32 - Number(bits))) >>> 0]
})
function ipv4(text) {
  const parts = String(text).split('.')
  if (parts.length !== 4 || parts.some(p => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return null
  return parts.reduce((n, p) => (n * 256) + Number(p), 0) >>> 0
}
/** True for an address inside Claude's outbound ranges (IPv4, or IPv4 mapped into IPv6). */
export function isClaudeCloud(ip) {
  const n = ipv4(String(ip || '').replace(/^::ffff:/i, ''))
  return n !== null && CLAUDE_RANGES.some(([base, mask]) => ((n & mask) >>> 0) === ((base & mask) >>> 0))
}
export const CLAUDE_CLOUD = 'Claude 云端'

// Against sharing one account and against carrying the collection away (decided 12-25, with sign-in).
// A call that pages past BULK_OFFSET rows is marked bulk: one call returns at most 20, so this is the
// sixth page or later, and when points are charged a bulk call is charged as a batch. An account that
// takes BULK_ROWS rows in a day, or calls from SHARED_ADDRESSES or more addresses within
// SHARED_MINUTES, is listed for a person to look at; nothing is blocked on these alone.
export const BULK_OFFSET = 100
export const BULK_ROWS = 1000
export const SHARED_ADDRESSES = 5
export const SHARED_MINUTES = 10

/** One caller is one address. Several people behind one network count once; rows written before addresses were kept count as none. */
export const callerKey = row => row.ip
/** A row that tells one caller from another: an address of its own, not one of Claude's shared servers. */
const countable = row => !row.private && row.ip && !isClaudeCloud(row.ip) && (!EVENTS.has(row.tool) || row.tool === CONNECT)

/** Counts only: what is left of a day after its raw lines are deleted. */
export function summarize(date, rows) {
  const tools = new Map(), via = new Map(), clients = new Map(), filters = new Map(), keywords = new Map(), opened = new Map()
  let zero = 0, errors = 0, hidden = 0, connections = 0, events = 0
  const callers = new Set(), accounts = new Set()
  for (const row of rows) {
    if (countable(row)) callers.add(callerKey(row))
    if (row.account) accounts.add(row.account)
    if (row.tool === CONNECT) { connections += 1; if (!row.private) bump(clients, row.client || 'unknown'); continue }
    if (isEvent(row)) { events += 1; continue }
    bump(tools, row.tool); bump(via, row.via)
    if (row.private) { hidden += 1; continue }
    bump(clients, row.client || 'unknown')
    if (row.zero) zero += 1
    if (!row.ok) errors += 1
    for (const name of FILTERS) for (const value of [].concat(row.args?.[name] ?? [])) bump(filters, name + '=' + value)
    for (const keyword of keywordsOf(row)) bump(keywords, keyword)
    for (const id of row.opened || []) bump(opened, id)
  }
  return {
    date, calls: rows.length - connections - events, connections, logging_off: hidden, zero, errors, callers: callers.size, accounts: accounts.size,
    tools: Object.fromEntries(top(tools, 50)), via: Object.fromEntries(top(via)), clients: Object.fromEntries(top(clients, 30)),
    filters: Object.fromEntries(top(filters, 100)),
    // A keyword only one call used could still point at one person: dropped.
    keywords: Object.fromEntries(top(keywords, 100, 2)),
    opened: Object.fromEntries(top(opened, 100)),
  }
}

/** Raw files older than `keepDays` become one line of counts each, then are deleted. */
export async function compact(dir, { now = new Date(), keepDays = KEEP_DAYS } = {}) {
  const limit = day(new Date(now.getTime() - keepDays * 86400e3))
  const done = []
  for (const file of (await readdir(dir)).sort()) {
    const match = /^usage-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(file)
    if (!match || match[1] >= limit) continue
    await appendFile(join(dir, 'summary.jsonl'), JSON.stringify(summarize(match[1], await readDay(dir, file))) + '\n', { mode: 0o600 })
    await rm(join(dir, file))
    done.push(match[1])
  }
  return done
}

// ---- the administrator's report ---------------------------------------------

async function load(dir, from, to) {
  const rows = []
  let files = []
  try { files = await readdir(dir) } catch { return rows }
  for (const file of files.sort()) {
    const match = /^usage-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(file)
    if (match && match[1] >= from && match[1] <= to) rows.push(...await readDay(dir, file))
  }
  return rows
}

const share = (part, whole) => (whole ? Math.round(part / whole * 1000) / 10 : 0)

/** Everything the research-demand page shows, as plain data. */
export async function report(dir, { days = 7, now = new Date(), profiles = {}, entitlements = {} } = {}) {
  const to = day(now)
  const from = day(new Date(now.getTime() - (days - 1) * 86400e3))
  const before = day(new Date(now.getTime() - (2 * days - 1) * 86400e3))
  const all = await load(dir, before, to)
  const inPeriod = all.filter(r => r.ts.slice(0, 10) >= from)
  const connections = inPeriod.filter(r => r.tool === CONNECT)
  const rows = inPeriod.filter(r => !isEvent(r))
  const earlier = all.filter(r => r.ts.slice(0, 10) < from && !isEvent(r))
  const open = rows.filter(r => !r.private)
  const asked = open.filter(r => r.args?.question)

  const count = (list, read) => { const map = new Map(); for (const row of list) for (const v of [].concat(read(row) ?? [])) bump(map, v); return map }
  const keywordsNow = count(open, keywordsOf)
  const keywordsBefore = count(earlier.filter(r => !r.private), keywordsOf)
  const filterCounts = name => top(count(open, r => r.args?.[name]), 12).map(([value, n]) => ({ value: String(value), n }))

  // Papers asked for by ID in the same task: what people read together.
  const tasks = new Map()
  for (const row of open) if (row.task) tasks.set(row.task, [...(tasks.get(row.task) || []), row])
  const pairs = new Map()
  for (const calls of tasks.values()) {
    const ids = [...new Set(calls.flatMap(r => r.opened || []))].sort().slice(0, 12)
    for (let i = 0; i < ids.length; i += 1) for (let j = i + 1; j < ids.length; j += 1) bump(pairs, ids[i] + '  +  ' + ids[j])
  }
  const byClient = new Map()
  for (const row of open) {
    const c = byClient.get(row.client || 'unknown') || { calls: 0, tools: new Map(), tasks: new Set(), zero: 0 }
    c.calls += 1; bump(c.tools, row.tool); if (row.task) c.tasks.add(row.task); if (row.zero) c.zero += 1
    byClient.set(row.client || 'unknown', c)
  }
  const byDay = new Map()
  for (const row of rows) bump(byDay, row.ts.slice(0, 10))

  // Callers: one per address, connections included (a client that only says hello still came).
  // Claude's servers are one row of their own and are not counted as callers: every claude.ai
  // user comes from the same few addresses.
  const seenBefore = new Set(all.filter(r => r.ts.slice(0, 10) < from && countable(r)).map(callerKey))
  const people = new Map()
  const cloudAddresses = new Set()
  for (const row of inPeriod) {
    if (row.private || !row.ip || (isEvent(row) && row.tool !== CONNECT)) continue
    const cloud = isClaudeCloud(row.ip)
    if (cloud) cloudAddresses.add(row.ip)
    const key = cloud ? CLAUDE_CLOUD : callerKey(row)
    const p = people.get(key) || { ip: cloud ? CLAUDE_CLOUD : row.ip, cloud, first: row.ts, last: row.ts, days: new Set(), calls: 0, connects: 0,
      clients: new Set(), tools: new Map(), questions: 0, zero: 0, last_question: null, lang: null, ua: null, ref: null }
    p.last = row.ts; p.days.add(row.ts.slice(0, 10))
    if (row.tool === CONNECT) { p.connects += 1; p.clients.add(row.hello?.name ? [row.hello.name, row.hello.version].filter(Boolean).join('/') : row.client || 'unknown') }
    else {
      p.calls += 1; bump(p.tools, row.tool); p.clients.add(row.client || 'unknown')
      if (row.zero) p.zero += 1
      if (row.args?.question) p.questions += 1
      if (row.args?.question || row.args?.q) p.last_question = row.args.question || row.args.q
    }
    p.lang ||= row.lang || null; p.ua = row.ua || p.ua; p.ref ||= row.ref || null
    people.set(key, p)
  }
  const cloud = people.get(CLAUDE_CLOUD)
  const callersOnly = [...people.values()].filter(p => !p.cloud)
  const callersByDay = new Map()
  for (const row of inPeriod) if (countable(row)) callersByDay.set(row.ts.slice(0, 10), (callersByDay.get(row.ts.slice(0, 10)) || new Set()).add(callerKey(row)))
  const question = r => ({ at: r.ts.slice(0, 16).replace('T', ' '), question: r.args.question, keywords: r.args.keywords || [],
    filters: Object.fromEntries(FILTERS.filter(k => r.args[k] !== undefined).map(k => [k, r.args[k]])), results: r.n, client: r.client, task: r.task || null })
  // Asked more than once, or asked and not answered: candidates for a topic page.
  const sets = new Map()
  for (const row of asked) {
    const key = keywordsOf(row).sort().slice(0, 4).join(' + ')
    if (!key) continue
    const s = sets.get(key) || { keywords: key, times: 0, zero: 0, example: row.args.question }
    s.times += 1; if (row.zero || row.relaxed) s.zero += 1
    sets.set(key, s)
  }
  return {
    period: { from, to, days }, generated_at: now.toISOString(),
    totals: { calls: rows.length, connections: connections.length,
      callers: callersOnly.length, new_callers: callersOnly.filter(p => !seenBefore.has(p.ip)).length,
      returning_callers: callersOnly.filter(p => p.days.size > 1).length,
      claude_cloud: { addresses: cloudAddresses.size, calls: cloud?.calls || 0, connects: cloud?.connects || 0 }, logging_off: rows.length - open.length, questions: asked.length, tasks: tasks.size,
      zero_results: open.filter(r => r.zero).length, zero_share: share(open.filter(r => r.zero).length, open.length),
      near_misses: open.filter(r => !r.zero && r.relaxed).length,
      errors: open.filter(r => !r.ok).length, median_ms: open.length ? open.map(r => r.ms).sort((a, b) => a - b)[Math.floor(open.length / 2)] : null },
    calls_by_day: [...byDay].sort().map(([date, n]) => ({ date, n })),
    callers_by_day: [...callersByDay].sort().map(([date, set]) => ({ date, n: set.size })),
    callers: [...people.values()].sort((a, b) => b.calls - a.calls || b.connects - a.connects || b.last.localeCompare(a.last)).slice(0, 200).map(p => ({
      ip: p.ip, cloud: p.cloud, first: p.first.slice(0, 16).replace('T', ' '), last: p.last.slice(0, 16).replace('T', ' '), days: p.days.size,
      calls: p.calls, connects: p.connects, questions: p.questions, zero: p.zero, new: !p.cloud && !seenBefore.has(p.ip),
      clients: [...p.clients].join('、'), tools: top(p.tools, 4).map(([t, n]) => t + ' ' + n).join(', '),
      last_question: p.last_question, lang: p.lang, ua: p.ua, ref: p.ref })),
    tools: top(count(rows, r => r.tool), 30).map(([tool, n]) => ({ tool, n })),
    via: top(count(rows, r => r.via)).map(([via, n]) => ({ via, n })),
    recent_questions: asked.slice(-50).reverse().map(question),
    zero_result_questions: open.filter(r => (r.zero || r.relaxed) && (r.args?.question || r.args?.q)).slice(-50).reverse()
      .map(r => ({ at: r.ts.slice(0, 16).replace('T', ' '), tool: r.tool, asked: r.args.question || r.args.q, keywords: r.args.keywords || [], client: r.client })),
    missing_keywords: top(count(open, r => r.missing), 30).map(([keyword, n]) => ({ keyword, n })),
    connected_programs: top(count(connections.filter(r => !r.private), r => r.client || 'unknown'), 20).map(([client, n]) => ({ client, n })),
    keywords: top(keywordsNow, 30).map(([keyword, n]) => ({ keyword, n })),
    rising_keywords: top(new Map([...keywordsNow].map(([k, n]) => [k, n - (keywordsBefore.get(k) || 0)])), 15, 2)
      .map(([keyword, growth]) => ({ keyword, now: keywordsNow.get(keyword), before: keywordsBefore.get(keyword) || 0, growth })),
    interest: { market: filterCounts('market'), task: filterCounts('task'), method: filterCounts('method'), domain: filterCounts('domain'), topic: filterCounts('topic') },
    opened_records: top(count(open, r => r.opened), 20).map(([id, n]) => ({ id, n })),
    read_together: top(pairs, 15, 2).map(([pair, n]) => ({ pair, n })),
    clients: [...byClient].sort((a, b) => b[1].calls - a[1].calls).slice(0, 20).map(([client, c]) => ({
      client, calls: c.calls, tasks: c.tasks.size, zero_share: share(c.zero, c.calls), tools: top(c.tools, 4).map(([t, n]) => t + ' ' + n).join(', ') })),
    topic_candidates: [...sets.values()].filter(s => s.times >= 2 || s.zero).sort((a, b) => b.times - a.times || b.zero - a.zero).slice(0, 20),
    ...accountReport({ all, inPeriod, open, from, to, profiles, entitlements }),
    tool_quality: toolQuality(open),
  }
}

/**
 * Signed-in accounts worth a look: those that took many rows in a day or paged deep (bulk), and
 * those called from many addresses at once (shared). Claude's servers count as one address, since
 * one person on Claude's web connector comes from many of them.
 */
function misuseOf(signed, profileOf) {
  const days = new Map()
  for (const row of signed) {
    const key = row.account + '|' + row.ts.slice(0, 10)
    const d = days.get(key) || { account: row.account, date: row.ts.slice(0, 10), rows: 0, paged: 0, bulk_calls: 0 }
    d.rows += Array.isArray(row.ids) ? row.ids.length : 0
    if (Number(row.args?.offset) > 0) d.paged += 1
    if (row.bulk) d.bulk_calls += 1
    days.set(key, d)
  }
  const bulk = [...days.values()].filter(d => d.bulk_calls || d.rows >= BULK_ROWS)
    .sort((a, b) => b.rows - a.rows || b.bulk_calls - a.bulk_calls).slice(0, 50)
    .map(d => ({ ...d, email: profileOf(d.account).email || null }))

  const byAccount = new Map()
  for (const row of signed) if (row.ip) (byAccount.get(row.account) || byAccount.set(row.account, []).get(row.account)).push(row)
  const shared = []
  for (const [account, rows] of byAccount) {
    const at = rows.map(r => ({ t: Date.parse(r.ts), ip: isClaudeCloud(r.ip) ? CLAUDE_CLOUD : r.ip, ts: r.ts })).sort((a, b) => a.t - b.t)
    let start = 0, most = 0, when = null
    for (let end = 0; end < at.length; end++) {
      while (at[end].t - at[start].t > SHARED_MINUTES * 60e3) start++
      const n = new Set(at.slice(start, end + 1).map(r => r.ip)).size
      if (n > most) { most = n; when = at[start].ts }
    }
    if (most >= SHARED_ADDRESSES) shared.push({ account, email: profileOf(account).email || null, addresses: most,
      at: when.slice(0, 16).replace('T', ' '), all_addresses: new Set(at.map(r => r.ip)).size })
  }
  shared.sort((a, b) => b.addresses - a.addresses)
  const flags = new Map()
  const flag = (id, text) => flags.set(id, flags.has(id) && !flags.get(id).includes(text) ? flags.get(id) + '、' + text : flags.get(id) || text)
  for (const b of bulk) flag(b.account, '批量取数')
  for (const s of shared) flag(s.account, '多地址同时用')
  return { bulk, shared, flags }
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : null)
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10)
const domainOf = email => (typeof email === 'string' && email.includes('@') ? email.split('@').pop().toLowerCase() : null)
/** Who a row is, for counting people: the account when signed in, else the address (Claude's servers: nobody). */
const personOf = row => row.account || (countable(row) ? 'ip:' + row.ip : null)

/** Calls, people, time, errors and empty answers per tool. */
function toolQuality(open) {
  const by = new Map()
  for (const row of open) {
    const t = by.get(row.tool) || { calls: 0, people: new Set(), ms: [], errors: 0, zero: 0 }
    t.calls += 1; const who = personOf(row); if (who) t.people.add(who)
    if (typeof row.ms === 'number') t.ms.push(row.ms)
    if (!row.ok) t.errors += 1
    if (row.zero) t.zero += 1
    by.set(row.tool, t)
  }
  return [...by].sort((a, b) => b[1].calls - a[1].calls).map(([tool, t]) => {
    const ms = t.ms.sort((a, b) => a - b)
    return { tool, calls: t.calls, users: t.people.size, p50_ms: pct(ms, 0.5), p95_ms: pct(ms, 0.95), error_share: share(t.errors, t.calls), zero_share: share(t.zero, t.calls) }
  })
}

/**
 * Signed-in use: accounts, the way from connecting to coming back, institutions by e-mail
 * domain, clients and kinds of sign-in, plans. `profiles` and `entitlements` are the files
 * auth.mjs keeps (profiles.json, entitlements.json); without them those columns stay empty.
 */
function accountReport({ all, inPeriod, open, from, to, profiles, entitlements }) {
  const profileOf = id => profiles.accounts?.[id] || {}
  const planOf = id => {
    const e = entitlements.accounts?.[id]
    return e && (!e.until || e.until >= to) ? e.plan || 'free' : 'free'
  }
  const signed = open.filter(r => r.account)
  const firstSeen = new Map()
  for (const row of all) if (row.account && !row.private && !isEvent(row) && !firstSeen.has(row.account)) firstSeen.set(row.account, row.ts)
  for (const [id, p] of Object.entries(profiles.accounts || {})) if (p.first_seen && (!firstSeen.has(id) || p.first_seen < firstSeen.get(id))) firstSeen.set(id, p.first_seen)
  const activeDays = new Map()
  for (const row of all) if (row.account && !row.private && !isEvent(row)) (activeDays.get(row.account) || activeDays.set(row.account, new Set()).get(row.account)).add(row.ts.slice(0, 10))

  const people = new Map()
  for (const row of signed) {
    const a = people.get(row.account) || { first: row.ts, last: row.ts, days: new Set(), calls: 0, tools: new Map(), clients: new Set(), zero: 0, last_question: null }
    a.last = row.ts; a.days.add(row.ts.slice(0, 10)); a.calls += 1; bump(a.tools, row.tool)
    a.clients.add(row.client || 'unknown'); if (row.zero) a.zero += 1
    if (row.args?.question || row.args?.q) a.last_question = row.args.question || row.args.q
    people.set(row.account, a)
  }
  const isNew = id => (firstSeen.get(id) || '').slice(0, 10) >= from
  const byDay = new Map()
  for (const row of signed) (byDay.get(row.ts.slice(0, 10)) || byDay.set(row.ts.slice(0, 10), new Set()).get(row.ts.slice(0, 10))).add(row.account)
  const weekFrom = addDays(to, -6)
  const weekly = new Set(signed.filter(r => r.ts.slice(0, 10) >= weekFrom).map(r => r.account))

  // From connecting to coming back. The first two steps count addresses (nobody has an account
  // yet): every address that connected or was asked to sign in, plus the address each new account
  // first called from. Claude's servers are left out, as everywhere, since one address there is many
  // people. Each later step is a part of the one before: came back on a later day, then still came
  // 7 days or more after the first.
  const own = r => !r.private && r.ip && !isClaudeCloud(r.ip)
  const asked = inPeriod.filter(r => r.tool === AUTH_REQUIRED && !r.private)
  const newcomers = [...people.keys()].filter(isNew)
  const firstIp = new Map()
  for (const row of signed) if (own(row) && !firstIp.has(row.account)) firstIp.set(row.account, row.ip)
  const connected = new Set([...inPeriod.filter(r => (r.tool === CONNECT || r.tool === AUTH_REQUIRED) && own(r)).map(r => r.ip),
    ...newcomers.map(id => firstIp.get(id)).filter(Boolean)]).size
  const prompted = new Set(asked.filter(r => r.reason !== 'invalid' && own(r)).map(r => r.ip)).size
  const cameBack = (id, after) => {
    const first = (firstSeen.get(id) || '').slice(0, 10)
    return [...(activeDays.get(id) || [])].some(d => d >= addDays(first, after))
  }
  const orgs = new Map()
  for (const [id, a] of people) {
    const domain = domainOf(profileOf(id).email) || '（邮箱未知）'
    const o = orgs.get(domain) || { accounts: 0, calls: 0 }
    o.accounts += 1; o.calls += a.calls
    orgs.set(domain, o)
  }
  const spread = read => {
    const map = new Map()
    for (const row of signed) { const key = read(row); const e = map.get(key) || { accounts: new Set(), calls: 0 }; e.accounts.add(row.account); e.calls += 1; map.set(key, e) }
    return [...map].sort((a, b) => b[1].accounts.size - a[1].accounts.size || b[1].calls - a[1].calls).map(([name, e]) => ({ name, accounts: e.accounts.size, calls: e.calls }))
  }
  const plans = new Map()
  for (const id of people.keys()) bump(plans, planOf(id))
  const misuse = misuseOf(signed, profileOf)
  const slowed = new Map()
  for (const row of inPeriod.filter(r => r.tool === RATE_LIMITED && !r.private)) bump(slowed, row.account || (isClaudeCloud(row.ip) ? CLAUDE_CLOUD : row.ip || '-'))

  return {
    accounts: {
      totals: { accounts: people.size, new_accounts: newcomers.length, returning: [...people.values()].filter(a => a.days.size > 1).length,
        weekly_active: weekly.size, signed_calls: signed.length, signed_share: share(signed.length, open.length),
        bulk_accounts: new Set(misuse.bulk.map(b => b.account)).size, shared_accounts: misuse.shared.length },
      funnel: [
        { step: 'connected', label: '连上来（按 IP）', n: connected },
        { step: 'asked_to_sign_in', label: '看到登录提示（按 IP）', n: prompted, events: asked.length },
        { step: 'signed_in', label: '登录后第一次调用（新账号）', n: newcomers.length },
        { step: 'came_back', label: '之后哪天又来了', n: newcomers.filter(id => cameBack(id, 1)).length },
        { step: 'day_7', label: '7 天以后还在用', n: newcomers.filter(id => cameBack(id, 7)).length },
      ],
      by_day: [...byDay].sort().map(([date, set]) => ({ date, n: set.size, new: [...set].filter(id => (firstSeen.get(id) || '').slice(0, 10) === date).length })),
      clients: spread(r => r.client || 'unknown'),
      plans: top(plans, 10).map(([plan, n]) => ({ plan, n })),
      rate_limited: top(slowed, 20).map(([who, n]) => ({ who, n })),
    },
    accounts_list: [...people].sort((a, b) => b[1].calls - a[1].calls || b[1].last.localeCompare(a[1].last)).slice(0, 500).map(([id, a]) => {
      const p = profileOf(id)
      return { account: id, email: p.email || null, role: p.role || null, affiliation: p.affiliation || null, plan: planOf(id),
        first_seen: (firstSeen.get(id) || a.first).slice(0, 16).replace('T', ' '), last: a.last.slice(0, 16).replace('T', ' '), days: a.days.size,
        calls: a.calls, zero: a.zero, new: isNew(id), flags: misuse.flags.get(id) || null, clients: [...a.clients].join('、'),
        tools: top(a.tools, 4).map(([t, n]) => t + ' ' + n).join(', '), last_question: a.last_question }
    }),
    misuse_bulk: misuse.bulk,
    misuse_shared: misuse.shared,
    orgs: [...orgs].sort((a, b) => b[1].accounts - a[1].accounts || b[1].calls - a[1].calls).slice(0, 50).map(([domain, o]) => ({ domain, ...o })),
  }
}

const SECTIONS = [
  ['calls_by_day', '每天调用次数', ['date', 'n'], ['日期', '次数']],
  ['callers_by_day', '每天的独立调用者（按 IP）', ['date', 'n'], ['日期', '人数']],
  ['callers', '调用者（按 IP，调用多的在前；经 Claude 网页版连接器来的合成一行「Claude 云端」，不算人数）', ['ip', 'first', 'last', 'days', 'calls', 'connects', 'questions', 'clients', 'tools', 'last_question', 'lang'],
    ['IP', '第一次 (UTC)', '最近 (UTC)', '来了几天', '调用', '连接', '提问', '客户端', '常用工具', '最近的问题', '语言']],
  ['tools', '各工具调用次数', ['tool', 'n'], ['工具', '次数']],
  ['via', '入口', ['via', 'n'], ['入口', '次数']],
  ['recent_questions', '最近的研究问题', ['at', 'question', 'keywords', 'filters', 'results', 'client'], ['时间 (UTC)', '问题', '搜索词', '筛选', '结果数', '客户端']],
  ['zero_result_questions', '没查到或只查到近似结果的问题', ['at', 'tool', 'asked', 'keywords', 'client'], ['时间 (UTC)', '工具', '问的是', '搜索词', '客户端']],
  ['missing_keywords', '库里一篇都没匹配到的搜索词', ['keyword', 'n'], ['搜索词', '次数']],
  ['keywords', '用得最多的搜索词', ['keyword', 'n'], ['搜索词', '次数']],
  ['rising_keywords', '比上一个周期涨得最快的搜索词', ['keyword', 'now', 'before', 'growth'], ['搜索词', '本期', '上期', '增加']],
  ['opened_records', '被打开最多的记录', ['id', 'n'], ['记录编号', '次数']],
  ['read_together', '同一次研究里一起看的论文', ['pair', 'n'], ['论文对', '次数']],
  ['connected_programs', '连接过的 MCP 客户端程序（程序自报的名称）', ['client', 'n'], ['程序', '连接次数']],
  ['clients', '各客户端的使用习惯', ['client', 'calls', 'tasks', 'zero_share', 'tools'], ['客户端', '调用', '研究任务数', '零结果占比 %', '常用工具']],
  ['topic_candidates', '值得整理成专题的问题', ['keywords', 'times', 'zero', 'example'], ['搜索词组合', '被问次数', '其中没查到', '问题示例']],
  ['accounts_list', '登录用户（调用多的在前）', ['email', 'affiliation', 'plan', 'first_seen', 'last', 'days', 'calls', 'clients', 'tools', 'flags'],
    ['邮箱', '单位', '方案', '首次 (UTC)', '最近 (UTC)', '来了几天', '调用', '客户端', '常用工具', '要看一下']],
  ['misuse_bulk', '批量取数的账号（某天取走 ' + BULK_ROWS + ' 条以上，或翻页翻过第 ' + BULK_OFFSET + ' 条）', ['email', 'account', 'date', 'rows', 'paged', 'bulk_calls'], ['邮箱', '账号', '日期', '取走条数', '翻页次数', '批量调用']],
  ['misuse_shared', '可能被多人共用的账号（' + SHARED_MINUTES + ' 分钟内从 ' + SHARED_ADDRESSES + ' 个以上地址调用）', ['email', 'account', 'addresses', 'at', 'all_addresses'], ['邮箱', '账号', '同时的地址数', '开始时间 (UTC)', '本期地址总数']],
  ['orgs', '按邮箱域名归并的单位', ['domain', 'accounts', 'calls'], ['邮箱域名', '账号数', '调用']],
  ['tool_quality', '各工具的质量', ['tool', 'calls', 'users', 'p50_ms', 'p95_ms', 'error_share', 'zero_share'], ['工具', '调用', '人数', '耗时中位 ms', '耗时 P95 ms', '出错 %', '零结果 %']],
]
const cell = value => (Array.isArray(value) ? value.join('、') : value && typeof value === 'object'
  ? Object.entries(value).map(([k, v]) => k + '=' + [].concat(v).join('/')).join(' ') : value ?? '')
const INTEREST = { market: '市场', task: '任务', method: '方法', domain: '金融领域', topic: '方向页' }

function tables(data) {
  const t = data.totals
  const list = SECTIONS.map(([key, title, fields, heads]) => ({ title, heads, rows: data[key].map(row => fields.map(f => cell(row[f]))) }))
  for (const [key, name] of Object.entries(INTEREST)) list.push({ title: '关心的' + name + '（按筛选条件）', heads: [name, '次数'], rows: data.interest[key].map(r => [r.value, r.n]) })
  return {
    title: '研究需求分析：' + data.period.from + ' 至 ' + data.period.to,
    lead: '独立调用者 ' + t.callers + ' 个（按 IP，其中新来的 ' + t.new_callers + ' 个、来过不止一天的 ' + t.returning_callers + ' 个），共 ' + t.calls + ' 次调用，其中 ' + t.questions + ' 次带研究问题，' + t.tasks + ' 个研究任务；零结果 ' + t.zero_results + ' 次（' + t.zero_share + '%），只查到近似结果 ' + t.near_misses + ' 次，出错 ' + t.errors + ' 次；MCP 客户端连接 ' + t.connections + ' 次（不算调用）；'
      + (t.claude_cloud && (t.claude_cloud.calls || t.claude_cloud.connects) ? '经 Claude 云端来的调用 ' + t.claude_cloud.calls + ' 次、连接 ' + t.claude_cloud.connects + ' 次，来自 ' + t.claude_cloud.addresses + ' 个 Claude 服务器地址，分不出是几个人，不算进调用者；' : '')
      + '关闭记录的调用 ' + t.logging_off + ' 次（只计次数）。' + (t.median_ms == null ? '' : '耗时中位数 ' + t.median_ms + ' 毫秒。'),
    note: '内部资料，不公开。问题原文已自动遮蔽邮箱、手机号、密钥。IP 只在原始记录里，原始记录保留 ' + KEEP_DAYS + ' 天，之后只留人数。',
    list,
  }
}

export function toMarkdown(data) {
  const { title, lead, note, list } = tables(data)
  const esc = value => String(value).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
  return ['# ' + title, '', lead, '', '> ' + note, '', ...list.flatMap(({ title: name, heads, rows }) => ['## ' + name, '',
    ...(rows.length ? ['| ' + heads.join(' | ') + ' |', '|' + heads.map(() => '---').join('|') + '|', ...rows.map(r => '| ' + r.map(esc).join(' | ') + ' |')] : ['（这段时间没有）']), ''])].join('\n')
}

export function toHtml(data) {
  const { title, lead, note, list } = tables(data)
  const esc = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{font:15px/1.6 -apple-system,"PingFang SC","Noto Sans SC",sans-serif;color:#1c2420;max-width:1080px;margin:32px auto;padding:0 20px}
h1{font-size:22px}h2{font-size:16px;margin:32px 0 8px}p.note{color:#5d6b64;font-size:13px}
table{border-collapse:collapse;width:100%;font-size:13.5px}th,td{text-align:left;padding:6px 10px;border-bottom:1px solid #e3e8e5;vertical-align:top}
th{color:#5d6b64;font-weight:500;white-space:nowrap}td:first-child{white-space:nowrap}.wrap{overflow-x:auto;border:1px solid #e3e8e5;border-radius:6px}
.empty{color:#8a958f}</style>
<h1>${esc(title)}</h1><p>${esc(lead)}</p><p class="note">${esc(note)}</p>
${list.map(({ title: name, heads, rows }) => `<h2>${esc(name)}</h2>` + (rows.length
    ? `<div class="wrap"><table><tr>${heads.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>`
    : '<p class="empty">（这段时间没有）</p>')).join('\n')}
</html>`
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    'log-dir': { type: 'string' }, 'state-dir': { type: 'string' }, days: { type: 'string', default: '7' }, format: { type: 'string', default: 'md' }, out: { type: 'string' },
  } })
  const dir = values['log-dir'] && resolve(values['log-dir'])
  if (!dir) throw new Error('Usage: node usage.mjs (report [--days N] [--format md|html|json] [--out FILE] | compact) --log-dir DIR')
  if (positionals[0] === 'compact') return console.log(JSON.stringify({ folded_days: await compact(dir) }))
  if (positionals[0] !== 'report') throw new Error('Unknown command')
  const days = Number(values.days)
  if (!Number.isInteger(days) || days < 1 || days > KEEP_DAYS) throw new Error('--days must be 1 to ' + KEEP_DAYS)
  // The sign-in state (auth.mjs) sits next to the usage records unless told otherwise.
  const state = resolve(values['state-dir'] || join(dir, '..', 'state'))
  const readJson = async name => { try { return JSON.parse(await readFile(join(state, name), 'utf8')) } catch { return {} } }
  const data = await report(dir, { days, profiles: await readJson('profiles.json'), entitlements: await readJson('entitlements.json') })
  const text = values.format === 'json' ? JSON.stringify(data, null, 2) : values.format === 'html' ? toHtml(data) : toMarkdown(data)
  if (!values.out) return console.log(text)
  await writeFile(resolve(values.out), text, { mode: 0o600 })
  await chmod(resolve(values.out), 0o600)
}

if (isEntry(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
