// How many of the guarded files a signed-in reader takes each day (12-31).
//
// nginx asks /check before it hands out a file under /files/ (auth_request) and passes the address
// it was asked for in X-Original-URI. Two kinds of taking are counted, per account and per day
// (Beijing time), the way research-report sites count them:
//   download  the address carries download=1 (the site's download buttons). FREE_PER_DAY free,
//             then COST points each once the reader confirms (pay=1); at most DOWNLOAD_PER_DAY.
//             Without points (the hosted endpoint's sign-in is off) every download up to the
//             daily most is free.
//   read      anything else: the site's reader, the code viewer, a script that leaves download=1
//             out. Never charged; at most READ_PER_DAY different ones, which no reader reaches.
// One "piece" is one PDF, or one report's folder of reproduction code (not each file in it). The
// same piece again the same day is not counted again (the reader asks for a file in many parts;
// a broken download is fetched again). A piece downloaded today may also be read.
//
// Only the sell-side reports and the reproduction code count (the platform's choice, 12-31); the
// other guarded files (journal attachments) only need a sign-in, as before.
//
// Kept in memory and written to <state dir>/file-quota.json at most once a minute and when the
// service stops: { day, accounts: { <account>: { d: [pieces], r: [pieces] } } }. Only today is kept.
import { jsonFile } from './auth.mjs'
import { PointsError } from './points.mjs'

export const QUOTA = Object.freeze({ freePerDay: 5, downloadPerDay: 30, readPerDay: 100, cost: 5 })
export const REPORTS = '/files/资料/卖方金工研报/'
export const CODE = '/files/资料/研报复现代码/'
// The reproduction code that needs a sign-in (iqf-files-guard.conf): notebooks and scripts.
const CODE_FILE = /\.(ipynb|py|ya?ml|json)$/i

/** Why a file is not handed out; nginx passes it on in X-Files-Limit. */
export const REASONS = Object.freeze({
  confirm: 'confirm',            // the free downloads of today are used: the next one costs points, not asked yet
  noPoints: 'no_points',         // asked, but the account has fewer points than one download costs
  downloadCap: 'download_cap',   // DOWNLOAD_PER_DAY reached
  readCap: 'read_cap',           // READ_PER_DAY reached
})

const whole = (env, name, fallback) => {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 0) throw new Error(name + ' must be a whole number, zero or above')
  return n
}

/** FPR_FILES_FREE_PER_DAY, FPR_FILES_DOWNLOAD_PER_DAY, FPR_FILES_READ_PER_DAY, FPR_FILES_COST. */
export function quotaConfig(env = process.env) {
  return {
    freePerDay: whole(env, 'FPR_FILES_FREE_PER_DAY', QUOTA.freePerDay),
    downloadPerDay: whole(env, 'FPR_FILES_DOWNLOAD_PER_DAY', QUOTA.downloadPerDay),
    readPerDay: whole(env, 'FPR_FILES_READ_PER_DAY', QUOTA.readPerDay),
    cost: whole(env, 'FPR_FILES_COST', QUOTA.cost),
  }
}

/** The day in Beijing (the readers' day), as 2026-12-31. */
export const dayOf = ms => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10)

/** The path as nginx resolves it: empty and "." segments dropped, ".." steps back; null when it steps above the root. */
function tidy(path) {
  const out = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') { if (!out.length) return null; out.pop() } else out.push(part)
  }
  return '/' + out.join('/') + (/\/\.{0,2}$/.test(path) && out.length ? '/' : '')
}

/**
 * What nginx asked for, from X-Original-URI ($request_uri: the path as sent, then the query):
 * { piece, download, pay }. `piece` is null for a file that is not counted.
 */
export function parseRequest(uri) {
  const text = String(uri || '')
  const at = text.indexOf('?')
  let path
  try { path = decodeURIComponent(at < 0 ? text : text.slice(0, at)) } catch { return { piece: null, download: false, pay: false } }
  const query = new URLSearchParams(at < 0 ? '' : text.slice(at + 1))
  const download = query.get('download') === '1'
  const pay = query.get('pay') === '1'
  // nginx looks the file up under the tidied path (// as /, ./ dropped, x/../ resolved) while
  // $request_uri keeps what the reader typed: tidy it the same way, or /files//… is the same
  // file to nginx and no piece here (not counted, not charged).
  path = tidy(path)
  if (path === null) return { piece: null, download, pay }
  let piece = null
  if (path.startsWith(REPORTS) && /\.pdf$/i.test(path)) piece = path
  else if (path.startsWith(CODE) && CODE_FILE.test(path)) {
    // /files/资料/研报复现代码/<category>/<report>/...: the report's folder is the piece.
    const below = path.slice(CODE.length).split('/').filter(Boolean)
    if (below.length >= 3) piece = CODE + below[0] + '/' + below[1] + '/'
  }
  return { piece, download, pay }
}

/**
 * The counter. `points` is the ledger (points.mjs) or null when points are off. `stateDir`
 * empty keeps everything in memory (tests).
 */
export function createFileQuota({ stateDir = '', config = QUOTA, points = null, now = () => Date.now(), saveEvery = 60_000 } = {}) {
  const file = jsonFile(stateDir, 'file-quota.json', () => ({ day: '', accounts: {} }))
  let state = null // { day, accounts }
  let loading = null
  let dirty = false
  let writing = Promise.resolve()

  async function current() {
    if (!state) {
      loading ||= file.read().then(data => { state = { day: String(data?.day || ''), accounts: data?.accounts && typeof data.accounts === 'object' ? data.accounts : {} } })
      await loading
    }
    const today = dayOf(now())
    if (state.day !== today) { state = { day: today, accounts: {} }; dirty = true }
    return state
  }
  const entryOf = (s, account) => {
    const found = s.accounts[account]
    if (found && Array.isArray(found.d) && Array.isArray(found.r)) return found
    return (s.accounts[account] = { d: [], r: [] })
  }
  const save = () => {
    if (!dirty || !state) return writing
    dirty = false
    const copy = JSON.parse(JSON.stringify(state))
    writing = writing.then(() => file.write(copy)).catch(error => { dirty = true; console.error('file-quota.json could not be written: ' + error.message) })
    return writing
  }
  const timer = stateDir && saveEvery ? setInterval(save, saveEvery) : null
  timer?.unref?.()

  return {
    config,
    /**
     * May `account` have the file nginx was asked for? { ok } or { ok: false, reason }.
     * A download past the free ones is charged here, once.
     */
    async decide(account, uri) {
      const { piece, download, pay } = parseRequest(uri)
      if (!piece || !account) return { ok: true }
      const s = await current()
      const entry = entryOf(s, account)
      if (entry.d.includes(piece)) return { ok: true }
      if (!download) {
        if (entry.r.includes(piece)) return { ok: true }
        if (entry.r.length >= config.readPerDay) return { ok: false, reason: REASONS.readCap }
        entry.r.push(piece); dirty = true
        return { ok: true }
      }
      if (entry.d.length >= config.downloadPerDay) return { ok: false, reason: REASONS.downloadCap }
      if (!points || entry.d.length < config.freePerDay || config.cost === 0) {
        entry.d.push(piece); dirty = true
        return { ok: true }
      }
      if (!pay) return { ok: false, reason: REASONS.confirm }
      // Counted before the charge, so the other parts of the same download that arrive meanwhile
      // are let through and nothing is charged twice; taken back if the charge does not happen.
      entry.d.push(piece)
      try {
        // All of the price or nothing, checked and taken in one turn of the ledger's queue: two
        // downloads that arrive together cannot both be paid for with points enough for one.
        await points.charge(account, 'download_file', config.cost) // priced here, not in COSTS (a download is not a tool)
        dirty = true
        return { ok: true, charged: config.cost }
      } catch (error) {
        const i = entry.d.indexOf(piece)
        if (i >= 0) entry.d.splice(i, 1)
        if (error instanceof PointsError) return { ok: false, reason: REASONS.noPoints }
        throw error
      }
    },
    /** What the reader has left today, for the site (GET /api/v1/files/quota); with `uri`, also what that file would need. */
    async view(account, uri = '') {
      const s = await current()
      const entry = s.accounts[account] || { d: [], r: [] }
      const balance = points ? (await points.balance(account)).balance : null
      const paying = Boolean(points) && config.cost > 0
      const out = {
        day: s.day,
        points: paying,
        balance,
        cost: paying ? config.cost : 0,
        free_per_day: paying ? config.freePerDay : config.downloadPerDay,
        free_left: Math.max(0, (paying ? config.freePerDay : config.downloadPerDay) - entry.d.length),
        downloads: entry.d.length,
        download_per_day: config.downloadPerDay,
        download_left: Math.max(0, config.downloadPerDay - entry.d.length),
        reads: entry.r.length,
        read_per_day: config.readPerDay,
        read_left: Math.max(0, config.readPerDay - entry.r.length),
      }
      if (uri) {
        const { piece } = parseRequest(uri)
        const done = Boolean(piece) && entry.d.includes(piece)
        out.file = {
          counted: Boolean(piece),
          downloaded_today: done,
          read_today: Boolean(piece) && (done || entry.r.includes(piece)),
          // What pressing download would do: free | confirm | no_points | download_cap
          download: !piece || done ? 'free'
            : entry.d.length >= config.downloadPerDay ? REASONS.downloadCap
            : !paying || entry.d.length < config.freePerDay ? 'free'
            : balance < config.cost ? REASONS.noPoints : REASONS.confirm,
          read: !piece || done || entry.r.includes(piece) || entry.r.length < config.readPerDay ? 'ok' : REASONS.readCap,
        }
      }
      return out
    },
    /** Today's counts of every account, for the admin dashboard. */
    async today() {
      const s = await current()
      return { day: s.day, download_per_day: config.downloadPerDay, read_per_day: config.readPerDay, accounts: Object.fromEntries(Object.entries(s.accounts).map(([a, e]) => [a, { downloads: e.d.length, reads: e.r.length }])) }
    },
    flush() { if (timer) clearInterval(timer); return save() },
  }
}
