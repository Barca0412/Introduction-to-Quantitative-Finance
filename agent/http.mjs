// The hosted endpoint: the same tools as the local program, over HTTP.
//
//   POST /mcp                  MCP (Streamable HTTP, stateless)
//   POST /mcp/private          the same, with usage logging turned off
//   GET  /api/v1/              what is here, as JSON
//   GET  /api/v1/openapi.json  OpenAPI 3.1 description
//   GET|POST /api/v1/<tool>    one tool; arguments as query string or JSON body
//   GET  /healthz              also memory now and at its highest, and the heavy calls running and in line (gates.mjs)
//   GET  /api/v1/files/quota[?f=<file address>]   the signed-in reader's downloads and reads of today (file-quota.mjs)
//   GET  /files-quota/today    every account's counts of today, for the admin dashboard (asked on the server; nginx does not forward it)
//   GET  /.well-known/oauth-protected-resource[/mcp]   where to sign in (when sign-in is on)
//
// Sign-in (auth.mjs) is off unless the administrator turns it on: optional keeps the
// account of callers who send a token, required asks everybody to sign in.
//
// Meant to listen on 127.0.0.1 behind the site's nginx (see README.md). The
// caller's address (X-Real-IP from nginx) limits request rates and goes into the
// usage log with the call; calls with logging turned off keep no address.
import http from 'node:http'
import { resolve } from 'node:path'
import { z } from 'zod'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createServer, message, VERSION, INSTRUCTIONS } from './mcp.mjs'
import { createPoints, pointsConfig, COSTS, PointsError } from './points.mjs'
import { createFileQuota, quotaConfig } from './file-quota.mjs'
import { pointsFor } from './queries.mjs'
import { tools, query, MAX_QUESTION } from './queries.mjs'
import { createUsageLog, clientName, CONNECT, AUTH_REQUIRED, RATE_LIMITED, POINTS_BACK, BUSY } from './usage.mjs'
import { createGates, gateConfig, isHeavy, collector } from './gates.mjs'
import { createAuth, authConfig, AuthError, challenge, signInNote, protectedResource, SITE } from './auth.mjs'

const MAX_BODY = 64 * 1024
// One MCP request may carry several messages. More than this in one request is refused.
export const MAX_BATCH = 10
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, Mcp-Protocol-Version, Mcp-Session-Id, X-Usage-Log',
  'Access-Control-Expose-Headers': 'WWW-Authenticate',
  'Access-Control-Max-Age': '86400',
}
const PRIVACY = 'Each call is kept for 180 days: time, tool, the question, keywords and filters you pass (e-mail addresses, phone numbers and keys are masked), '
  + 'the IDs of the records returned, how long it took, and the client program\'s name. Your name and account are not kept. '
  + 'To turn this off use /mcp/private, the header "X-Usage-Log: off", or log=off in the query string; then only "this tool was called once" is counted. '
  + 'Details: ' + SITE + '/agent/'
// With sign-in on, the sentence about the account is no longer true. Draft wording, to be approved before it goes live.
const PRIVACY_SIGNED = PRIVACY.replace('Your name and account are not kept. ',
  'When you sign in, calls are kept under your account, to count use and improve the service; they are not made public. ')
const privacyOf = mode => (mode === 'off' ? PRIVACY : PRIVACY_SIGNED)
const SIGN_IN = { off: 'none', optional: 'optional: OAuth (MCP authorization)', required: 'required: OAuth (MCP authorization)' }

const schemas = Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, z.toJSONSchema(tool.inputSchema, { io: 'input' })]))

class HttpError extends Error {
  /** `text` may be an object: it is then the whole JSON body. */
  constructor(status, text, headers) {
    super(typeof text === 'string' ? text : text.error)
    this.status = status; this.headers = headers
    if (typeof text !== 'string') this.body = text
  }
}

function send(res, status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...CORS, ...headers })
  res.end(text)
}

const UTF8 = new TextDecoder('utf-8', { fatal: true })
const GB18030 = new TextDecoder('gb18030')
/** Text from bytes. UTF-8 as it should be; bytes that are not UTF-8 are read as GBK (GB18030),
 * which is what a Chinese Windows program sends: %D4%F1%CA%B1 is 择时, not two question marks. */
export function decodeText(bytes) {
  try { return UTF8.decode(bytes) } catch { return GB18030.decode(bytes) }
}

/** %XX escapes and + as bytes; any other character as itself (a raw byte for those under 256,
 * which is how a byte the client did not escape arrives, else its UTF-8). */
function rawBytes(text) {
  const out = []
  const s = text.replace(/\+/g, ' ')
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '%' && /^[0-9a-f]{2}$/i.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; continue }
    const code = s.codePointAt(i)
    if (code < 256) out.push(code)
    else { out.push(...Buffer.from(String.fromCodePoint(code), 'utf8')); if (code > 0xffff) i += 1 }
  }
  return Buffer.from(out)
}

/** The query string of a request target, each name and value decoded by decodeText. */
export function queryOf(target) {
  const at = String(target).indexOf('?')
  const params = new URLSearchParams()
  if (at < 0) return params
  for (const part of String(target).slice(at + 1).split('#')[0].split('&')) {
    if (!part) continue
    const eq = part.indexOf('=')
    params.append(decodeText(rawBytes(eq < 0 ? part : part.slice(0, eq))), decodeText(rawBytes(eq < 0 ? '' : part.slice(eq + 1))))
  }
  return params
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new HttpError(413, 'Request body too large (limit ' + MAX_BODY + ' bytes). A question may have at most ' + MAX_QUESTION + ' characters.')
    chunks.push(chunk)
  }
  if (!size) return undefined
  try { return JSON.parse(decodeText(Buffer.concat(chunks))) } catch { throw new HttpError(400, 'The request body is not valid JSON') }
}

/** Query-string values in the types the tool's schema asks for. */
function fromQuery(name, params) {
  const args = {}
  for (const key of new Set(params.keys())) {
    const all = params.getAll(key)
    const type = schemas[name].properties?.[key]?.type
    if (type === 'array') args[key] = all.flatMap(v => v.split(',')).map(v => v.trim()).filter(Boolean)
    else if (all.length > 1) throw new HttpError(400, 'Invalid input: ' + key + ' was given more than once')
    else if ((type === 'integer' || type === 'number') && all[0].trim() !== '' && Number.isFinite(Number(all[0]))) args[key] = Number(all[0])
    else if (type === 'boolean' && ['true', 'false', '1', '0'].includes(all[0])) args[key] = all[0] === 'true' || all[0] === '1'
    else args[key] = all[0]
  }
  return args
}

function openapi(mode = 'off') {
  const paths = {}
  for (const [name, tool] of Object.entries(tools)) {
    const schema = schemas[name]
    const { $schema, ...body } = schema
    const responses = {
      200: { description: 'The tool\'s result', content: { 'application/json': { schema: { type: 'object' } } } },
      400: { description: 'Invalid input', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      404: { description: 'No record with this ID', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      429: { description: 'Too many requests' },
      503: { description: 'The service is busy or its data is unavailable; nothing was charged. Try again after Retry-After seconds.' },
    }
    paths['/api/v1/' + name] = {
      get: {
        operationId: name, summary: tool.description.split('. ')[0], description: tool.description, responses,
        parameters: [...Object.entries(schema.properties || {}).map(([key, value]) => ({
          name: key, in: 'query', required: (schema.required || []).includes(key), schema: value,
          ...(value.description && { description: value.description }),
          ...(value.type === 'array' && { style: 'form', explode: false }),
        })), { $ref: '#/components/parameters/log' }],
      },
      post: {
        operationId: name + '_post', summary: tool.description.split('. ')[0], description: tool.description, responses,
        parameters: [{ $ref: '#/components/parameters/log' }],
        requestBody: { required: true, content: { 'application/json': { schema: body } } },
      },
    }
  }
  return {
    openapi: '3.1.0',
    info: { title: 'AI + Finance Open Platform (quant.hfthnu.com)', version: VERSION,
      description: INSTRUCTIONS + '\n\n' + (mode === 'off' ? 'No key and no sign-in. ' : mode === 'optional' ? 'Sign-in is optional: send "Authorization: Bearer <OAuth access token>". ' : 'Sign in first (OAuth): send "Authorization: Bearer <OAuth access token>"; see ' + SITE + '/agent/ . ') + privacyOf(mode) },
    servers: [{ url: SITE }],
    paths,
    ...(mode !== 'off' && { security: mode === 'optional' ? [{}, { bearer: [] }] : [{ bearer: [] }] }),
    components: {
      ...(mode !== 'off' && { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'An OAuth access token from the sign-in service' } } }),
      parameters: { log: { name: 'log', in: 'query', required: false, schema: { type: 'string', enum: ['off'] }, description: 'log=off: do not keep this call\'s question, keywords, filters or record IDs.' } },
      schemas: { Error: { type: 'object', properties: { error: { type: 'string' } }, required: ['error'] } },
    },
  }
}

const clip = (value, max) => (typeof value === 'string' && value ? value.slice(0, max) : undefined)

/** The caller's address: nginx passes it in X-Real-IP; anything else is taken at its word only from this machine. */
export function callerOf(req) {
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
  return (local && String(req.headers['x-real-ip'] || '').slice(0, 64)) || req.socket.remoteAddress || '-'
}

/** Who is calling, as far as the request says: address and the headers a client sends on its own. */
export function whoOf(req) {
  const h = req.headers
  return {
    ip: callerOf(req),
    ua: clip(h['user-agent'], 300),
    lang: clip(h['accept-language'], 80),
    ref: clip(h.referer || h.origin, 200),
    proto: clip(h['mcp-protocol-version'], 20),
  }
}

/** The request handler. `usage` is a createUsageLog(); `allowedHosts` limits the Host header; `auth` is a createAuth(). */
export function createApp(source, { usage = createUsageLog(), allowedHosts, perMinute = 120, now = () => Date.now(), auth = createAuth({ mode: 'off' }), points = null, files = null, gates = createGates() } = {}) {
  // Whatever goes wrong while reading the data is the service's fault (503), not the caller's (400).
  const ours = read => async (...args) => { try { return await read(...args) } catch (error) { error.unavailable = true; throw error } }
  // Whatever else the data source carries (study, studies, coverage, applications) goes to the tools
  // as it is: a tool that answers from the command line must answer here too. Before 12-30 only
  // extra and names were passed on, so get_paper came back without the breakdown, check_papers
  // said the index was not loaded and applications were kept in memory instead of their file.
  const get = Object.assign(ours(source), source, { extra: ours(source.extra), names: ours(source.names) })
  const hosts = allowedHosts?.length ? new Set(allowedHosts.map(h => h.toLowerCase())) : null
  // Requests per caller in the current minute. Memory only, emptied every minute.
  let windowStart = now()
  let seen = new Map()
  function limited(req, account, count = 1) {
    if (now() - windowStart >= 60_000) { windowStart = now(); seen = new Map() }
    // A signed-in caller is counted by account, so one network's users do not share a limit.
    const caller = account ? 'account:' + account.account : callerOf(req)
    const n = (seen.get(caller) || 0) + count
    seen.set(caller, n)
    return n > perMinute ? Math.ceil((windowStart + 60_000 - now()) / 1000) : 0
  }

  /** Runs one tool and remembers what the privacy note says is remembered. */
  async function call({ name, args, via, req, isPrivate, meta, account }) {
    const started = performance.now()
    // A signed-in account pays in points: taken before the tool runs, so calls arriving together
    // cannot all spend the same last points, and given back when the tool fails.
    const paying = points && account ? account.account : null
    let result, error, hold, charged
    try {
      if (paying) {
        // Points the platform granted on an application are added before anything is taken.
        const granted = await get.applications?.pointsToAdd(paying)
        if (granted) await points.add(paying, granted)
        hold = await points.reserve(paying, name, { isPrivate })
      }
      // The account goes to the tools for its daily limits and its applications (request_quota).
      result = await query(get, name, args, { account: account?.account ?? null, usage: paying ? { points: await points.balance(paying) } : null })
      // The call is settled before its answer is sent: a list priced by the rows it returns (pointsFor)
      // has the difference from the tool's price taken or given back here. A call that cannot be settled
      // is not answered, so it is either paid for and answered or neither.
      if (hold) {
        const settled = await points.commit(hold.id, pointsFor(result, hold.cost))
        // The log says what the account had left once this call's price was taken, as it always has.
        if (settled) charged = settled.cost === hold.cost ? { cost: hold.cost, balance: hold.balance } : settled
      }
    } catch (e) { error = e; result = undefined; charged = undefined }
    // A price that cannot be given back now is given back when the service next starts (the call stays open in the ledger);
    // that must not hide why the tool failed.
    if (hold && error) await points.cancel(hold.id).catch(() => {})
    usage.record({ tool: name, via, client: clientName(req.headers['user-agent']), args: args && typeof args === 'object' ? args : {}, result,
      error: error && { message: message(error) }, ms: performance.now() - started, isPrivate, meta, who: whoOf(req), account, points: charged, request: hold?.id })
    if (account && !isPrivate) auth.remember(account)
    if (error) throw error
    return result
  }

  /**
   * A heavy tool (gates.mjs) waits for its turn here, before `call` takes any points: a call that is
   * told to come back later was never charged and leaves nothing open in the ledger. It is logged as
   * an event of its own, not as a call that failed.
   */
  async function gated(job, res) {
    if (!isHeavy(job.name, job.args)) return call(job)
    const gone = new AbortController()
    const hangUp = () => gone.abort()
    res.once('close', hangUp)
    let release
    try { release = await gates.enter(gone.signal) } catch (error) {
      if (error.reason !== 'gone') usage.record({ tool: BUSY, via: job.via, isPrivate: job.isPrivate, error: { message: error.reason }, reason: error.reason, of: job.name, client: clientName(job.req.headers['user-agent']), who: whoOf(job.req), account: job.account })
      throw error
    } finally { res.off('close', hangUp) }
    try { return await call(job) } finally { release() }
  }

  const index = () => ({
    name: 'AI + Finance Open Platform', site: SITE, version: VERSION, about: INSTRUCTIONS,
    mcp: { url: SITE + '/mcp', transport: 'streamable-http', sign_in: SIGN_IN[auth.mode], without_usage_log: SITE + '/mcp/private' },
    rest: { call: 'GET or POST ' + SITE + '/api/v1/<tool>', openapi: SITE + '/api/v1/openapi.json',
      example: SITE + '/api/v1/discover_papers?question=LLM+alpha+mining+out-of-sample&keywords=LLM,alpha+mining&has_code=true' },
    snapshot: SITE + '/data/v1/catalog.json', docs: SITE + '/agent/', privacy: privacyOf(auth.mode),
    ...(points && { points: { new_account: points.grant, costs: COSTS, balance: SITE + '/api/v1/account', note: 'A signed-in account pays these points for each call that succeeds. Points cannot be topped up yet.' } }),
    tools: Object.entries(tools).map(([name, tool]) => ({ name, description: tool.description, input: schemas[name] })),
  })

  /** What the signed-in account has left, and the price list. Asking costs nothing. */
  const accountView = async account => ({ account: account.account, points: await points.balance(account.account), costs: COSTS,
    note: 'Each call that succeeds costs the points listed under costs. Points cannot be topped up yet.' })

  async function mcp(req, res, isPrivate, account) {
    if (req.method !== 'POST') {
      return send(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'This endpoint answers POST only: it keeps no session and opens no event stream.' }, id: null }, { Allow: 'POST, OPTIONS' })
    }
    const body = await readBody(req)
    // A request with several messages counts as that many, so packing calls together is no way
    // around the limit. The request itself was counted once on the way in.
    const messages = Array.isArray(body) ? body.length : 1
    if (messages > MAX_BATCH) {
      return send(res, 400, { jsonrpc: '2.0', error: { code: -32600, message: 'One request may carry at most ' + MAX_BATCH + ' messages; this one has ' + messages + '. Send them in smaller groups.' }, id: null })
    }
    if (messages > 1) {
      const wait = limited(req, account, messages - 1)
      if (wait) {
        usage.record({ tool: RATE_LIMITED, via: 'mcp', isPrivate, client: clientName(req.headers['user-agent']), who: whoOf(req), account })
        throw new HttpError(429, 'Too many requests. Try again in ' + wait + ' seconds, or use the downloadable snapshot at ' + SITE + '/data/v1/catalog.json', { 'Retry-After': String(wait) })
      }
    }
    // Which programs connect: the name a client gives when it says hello.
    const hello = [].concat(body ?? []).find(m => m?.method === 'initialize')?.params?.clientInfo
    if (hello) usage.record({ tool: CONNECT, via: 'mcp', isPrivate, who: whoOf(req), account,
      client: clientName([hello.name, hello.version].filter(v => typeof v === 'string').join('/')),
      hello: { name: clip(hello.name, 80), version: clip(hello.version, 40), title: clip(hello.title, 80) } })
    const server = createServer(get, {
      hosted: !isPrivate,
      // A heavy call that is not taken comes back as an error result saying "try again in a few seconds" (mcp.mjs).
      run: (name, args, context) => gated({ name, args, via: 'mcp', req, isPrivate, account,
        meta: Object.keys(context?._meta || {}).filter(k => k !== 'progressToken' && /^[\w./-]{1,60}$/.test(k)).slice(0, 8) }, res),
    })
    if (points && account) {
      server.registerTool('get_points', {
        description: 'Points left on the signed-in account and what each tool costs. Asking costs nothing.',
        inputSchema: {}, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      }, async () => {
        const result = await accountView(account)
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result }
      })
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}) })
    for (const [key, value] of Object.entries(CORS)) res.setHeader(key, value)
    await server.connect(transport)
    await transport.handleRequest(req, res, body)
  }

  async function api(req, res, url, account) {
    const name = decodeURIComponent(url.pathname.slice('/api/v1/'.length)).replace(/\/$/, '')
    if (req.method !== 'GET' && req.method !== 'POST') throw new HttpError(405, 'Use GET or POST', { Allow: 'GET, POST, OPTIONS' })
    if (name === '' && req.method === 'GET') return send(res, 200, index(), { 'Cache-Control': 'public, max-age=300' })
    if (name === 'openapi.json' && req.method === 'GET') return send(res, 200, openapi(auth.mode), { 'Cache-Control': 'public, max-age=300' })
    if (name === 'account' && points && req.method === 'GET') {
      if (!account) throw new HttpError(401, signInNote(), { 'WWW-Authenticate': challenge(url.pathname) })
      return send(res, 200, await accountView(account))
    }
    if (!Object.hasOwn(tools, name)) throw new HttpError(404, 'Unknown tool. See ' + SITE + '/api/v1/ for the list.')
    const params = queryOf(req.url)
    const isPrivate = params.get('log') === 'off' || String(req.headers['x-usage-log']).toLowerCase() === 'off'
    params.delete('log')
    let args
    if (req.method === 'POST') {
      args = await readBody(req) ?? {}
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new HttpError(400, 'The request body must be a JSON object of arguments')
      if ([...params.keys()].length) throw new HttpError(400, 'Pass arguments in the JSON body or in the query string, not both')
    } else args = fromQuery(name, params)
    try {
      send(res, 200, await gated({ name, args, via: 'api', req, isPrivate, account }, res))
    } catch (error) {
      if (error instanceof HttpError) throw error
      if (error.busy) throw new HttpError(503, error.message, { 'Retry-After': String(error.retryAfter) })
      if (error instanceof PointsError) throw new HttpError(402, { error: error.message, points: error.points, docs: SITE + '/agent/' })
      if (error.unavailable) { console.error('data unavailable: ' + error.message); throw new HttpError(503, 'The data is temporarily unavailable. Try again shortly.') }
      throw new HttpError(/not found/i.test(error.message) ? 404 : 400, message(error))
    }
  }

  return async function handle(req, res) {
    try {
      const url = new URL(req.url, 'http://local')
      // Asked from the server itself (install.sh, an administrator) by address, so before the
      // host check. nginx does not forward it.
      if (url.pathname === '/healthz') {
        // No snapshot on disk (the site has not published one yet) is a state to report, not a crash.
        const names = await get.names().catch(() => [])
        return send(res, names.length ? 200 : 503, { ok: Boolean(names.length), version: VERSION, datasets: names, usage_log: usage.enabled, usage_log_failures: usage.failures(), sign_in: auth.mode, points: Boolean(points), ...(points && { points_pending: await points.pending() }), memory: gates.memoryState(), heavy: gates.state() })
      }
      // Asked by the web server before it hands out a file that needs a sign-in (nginx auth_request,
      // Caddy forward_auth): is the reader's website session good? 204 with the account in two
      // headers, or 401. Only the session cookie counts here, never an AI client's token.
      // With X-Original-URI (the file asked for) the day's downloads and reads are counted too
      // (file-quota.mjs): 403 with the reason in X-Files-Limit when this one is not to be had.
      // nginx's auth_request treats any other answer as an error, and on an error the file is
      // refused (503, nginx-account.conf): a request this server rejects before it gets here (a
      // control byte in a header: 400; headers over 16 KB: 431) must not open the files to anybody.
      if (url.pathname === '/check') {
        const reader = await auth.session(req)
        const original = req.headers['x-original-uri']
        let refused = null
        if (reader && files && original) {
          try { const answer = await files.decide(reader.account, String(original)); if (!answer.ok) refused = answer.reason } catch (error) { console.error('file quota: ' + (error?.stack || error)) }
        }
        res.writeHead(!reader ? 401 : refused ? 403 : 204, { 'Cache-Control': 'no-store', ...(reader && { 'X-Account-Id': reader.account, ...(reader.email && { 'X-Account-Email': reader.email }) }), ...(refused && { 'X-Files-Limit': refused }) })
        return res.end()
      }
      if (url.pathname === '/files-quota/today') {
        if (!files) throw new HttpError(404, 'Not counted here')
        return send(res, 200, await files.today())
      }
      if (hosts && !hosts.has(String(req.headers.host || '').toLowerCase())) throw new HttpError(421, 'This host name is not served here')
      if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end() }
      // The site asks before a download button is pressed: free, or how many points, or why not.
      if (url.pathname === '/api/v1/files/quota' || url.pathname === '/api/v1/files/quota/') {
        if (!files) throw new HttpError(404, 'Downloads are not counted here')
        const reader = await auth.session(req)
        if (!reader) throw new HttpError(401, 'Sign in on the website first')
        return send(res, 200, await files.view(reader.account, url.searchParams.get('f') || ''))
      }
      if (url.pathname === '/.well-known/oauth-protected-resource' || url.pathname.startsWith('/.well-known/oauth-protected-resource/')) {
        if (auth.mode === 'off') throw new HttpError(404, 'Sign-in is not turned on here')
        return send(res, 200, protectedResource(auth.config, url.pathname), { 'Cache-Control': 'public, max-age=3600' })
      }
      const isMcp = ['/mcp', '/mcp/', '/mcp/private', '/mcp/private/'].includes(url.pathname)
      const isPrivate = url.pathname.startsWith('/mcp/private')
      const isApi = url.pathname === '/api/v1' || url.pathname.startsWith('/api/v1/')
      // The index and the OpenAPI description stay open, so a program can find out how to sign in.
      const open = isApi && ['/api/v1', '/api/v1/', '/api/v1/openapi.json'].includes(url.pathname)
      let account = null
      if ((isMcp || isApi) && !open) {
        const via = isMcp ? 'mcp' : 'api'
        const refuse = (error, reason) => {
          usage.record({ tool: AUTH_REQUIRED, via, isPrivate, reason, client: clientName(req.headers['user-agent']), who: whoOf(req) })
          const wait = limited(req)
          if (wait) throw new HttpError(429, 'Too many requests. Try again in ' + wait + ' seconds.', { 'Retry-After': String(wait) })
          throw new HttpError(401, reason === 'missing' ? signInNote() : { error: error.message, docs: SITE + '/agent/' }, { 'WWW-Authenticate': challenge(url.pathname, error) })
        }
        try { account = await auth.identify(req) } catch (error) {
          if (!(error instanceof AuthError)) throw error
          refuse(error, 'invalid')
        }
        // The balance page of the website: a reader signed in there has a session cookie, not a token.
        if (!account && points && url.pathname.replace(/\/$/, '') === '/api/v1/account') account = await auth.session(req)
        if (!account && auth.mode === 'required') refuse(new AuthError(401, 'Sign-in required'), 'missing')
      }
      const wait = limited(req, account)
      if (wait) {
        usage.record({ tool: RATE_LIMITED, via: isMcp ? 'mcp' : 'api', isPrivate, client: clientName(req.headers['user-agent']), who: whoOf(req), account })
        throw new HttpError(429, 'Too many requests. Try again in ' + wait + ' seconds, or use the downloadable snapshot at ' + SITE + '/data/v1/catalog.json', { 'Retry-After': String(wait) })
      }
      if (url.pathname === '/mcp' || url.pathname === '/mcp/') return await mcp(req, res, false, account)
      if (url.pathname === '/mcp/private' || url.pathname === '/mcp/private/') return await mcp(req, res, true, account)
      if (isApi) return await api(req, res, url, account)
      throw new HttpError(404, 'Not found. Start at ' + SITE + '/api/v1/')
    } catch (error) {
      if (res.headersSent) return res.end()
      if (!(error instanceof HttpError)) console.error('request failed: ' + (error?.stack || error))
      const body = error instanceof HttpError ? (error.body || { error: error.message }) : { error: 'Internal error' }
      send(res, error instanceof HttpError ? error.status : 500, body, error.headers)
    }
  }
}

/** `node server.mjs serve`: listens until the process is told to stop. */
/**
 * What is said when calls the service before did not finish are given back: the service's own log
 * gets how many and how much; which account and which call go to the usage log only, and for a call
 * made in private mode not there either.
 */
export function recoveryReport(usage, say = console.error) {
  return { report(holds) {
    say('points: gave back ' + holds.reduce((sum, h) => sum + h.cost, 0) + ' point(s) for ' + holds.length + ' call(s) the service before did not finish')
    for (const h of holds) usage.record({ tool: POINTS_BACK, via: 'start', isPrivate: Boolean(h.private), reason: h.tool, points: { cost: h.cost }, request: h.id, account: { account: h.account } })
  } }
}

export async function listen(get, { port = '8732', host = '127.0.0.1', 'log-dir': logDir, 'allowed-host': allowedHosts } = {}) {
  const usage = createUsageLog({ dir: logDir && resolve(logDir) })
  // Sign-in settings come from the environment (the service's EnvironmentFile), secrets included.
  const config = authConfig(process.env)
  if (config.mode !== 'off' && !config.stateDir) throw new Error('FPR_STATE_DIR is required when sign-in is on (account profiles and plans are kept there)')
  const auth = createAuth(config)
  // Points go with sign-in: without accounts there is nobody to charge.
  const points = config.mode !== 'off' ? createPoints({ stateDir: config.stateDir, ...pointsConfig(process.env) }) : null
  // The day's downloads and reads of the guarded files. Kept in the state directory, or beside the
  // usage log when sign-in is off (the site's sign-in still works then: /check reads its cookie).
  const files = createFileQuota({ stateDir: config.stateDir || (logDir ? resolve(logDir) : ''), config: quotaConfig(process.env), points })
  // Calls the service before this one did not live to finish get their points back, before any new call is taken.
  // The service's own log says how many; who they were goes to the usage log only (and not at all for private calls).
  if (points) {
    const back = await points.recover(recoveryReport(usage))
    if (!back.calls && !back.waiting) console.error('points: no unsettled calls at the start')
  }
  // Heavy calls take turns, and none is taken while memory is above FPR_MEMORY_GATE_MB (gates.mjs).
  const limits = gateConfig(process.env)
  const gates = createGates({ ...limits, gc: limits.memoryLimit ? collector() : null })
  // Memory at its highest is seen between calls too.
  setInterval(gates.sample, 1000).unref()
  const server = http.createServer(createApp(get, { usage, allowedHosts, auth, points, files, gates }))
  server.requestTimeout = 30_000
  server.headersTimeout = 15_000
  await new Promise((ok, fail) => server.once('error', fail).listen(Number(port), host, ok))
  console.error('finpaperradar hosted endpoint: http://' + host + ':' + server.address().port + '  (usage log: ' + (logDir ? resolve(logDir) : 'off') + ', sign-in: ' + config.mode + ', heavy calls: ' + limits.running + ' at a time, ' + limits.queued + ' in line, memory gate: ' + (limits.memoryLimit ? limits.memoryLimit / 1048576 + ' MB' : 'off') + ')')
  // Read the data now, so the first caller does not wait for it. Without data the service
  // still starts and picks the snapshot up when the site publishes one.
  // The paper index after them, so what it takes to load shows at the start and not under a caller.
  get.names().then(names => Promise.all(names.map(name => get(name))))
    .catch(error => console.error('no data yet: ' + error.message))
    .then(() => get.coverage?.()).catch(() => {})
  // At a stop the calls being answered are let finish; a call still open after that (there should be none) is given back.
  const settle = async () => { if (points) console.error('points: unsettled calls at the stop: ' + await points.close().catch(error => 'not known (' + error.message + ')')) }
  const stop = () => { gates.stop(); server.close(() => settle().then(() => Promise.all([usage.flush(), auth.flush(), points?.flush(), files.flush()])).finally(() => process.exit(0))); server.closeIdleConnections?.() }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  return { listening: true, server, usage }
}
