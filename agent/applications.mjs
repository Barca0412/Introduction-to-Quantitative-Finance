// Readers asking, through their AI, for more than the daily limits or the points they have (12-29).
//
// One application is: what (one of WHAT), the reader's reason in their own words, the use, how much
// and until when. The first application for each thing gives a little at once (TEMPORARY), so the
// research in hand is not stopped; everything else waits for the platform to decide in the admin
// dashboard. An approved one raises that account's own limit until its end date.
//
// Kept beside points.json in the MCP service's state directory:
//   applications.json  { applications: [ { id, account, what, reason, purpose, amount, until, question,
//                        status, created_at, decided_at, granted_now, approved, reply, usage } ] }
// The whole file is rewritten on each change, one writer at a time, like points.json.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'

export const WHAT = ['roster_per_day', 'points', 'papers_per_day', 'bulk_data']
export const PURPOSES = ['research_project', 'review_or_paper', 'teaching', 'learning', 'commercial', 'other']
export const STATUSES = ['received', 'approved', 'declined']
/** What the first application for each thing gives at once. bulk_data gives nothing: the platform writes back. */
export const TEMPORARY = Object.freeze({ roster_per_day: 10, points: 200, papers_per_day: 50, bulk_data: 0 })
export const PER_DAY = 3
export const REASON = { min: 20, max: 500 }

/** FINPAPERRADAR_TEMPORARY_GRANTS: "roster_per_day=10,points=200,papers_per_day=50" changes the numbers above. */
export function temporaryGrants(env = process.env) {
  const out = { ...TEMPORARY }
  for (const part of String(env.FINPAPERRADAR_TEMPORARY_GRANTS || '').split(',').filter(Boolean)) {
    const [key, value] = part.split('=').map(s => s.trim())
    const n = Number(value)
    if (!WHAT.includes(key) || !Number.isInteger(n) || n < 0) throw new Error('FINPAPERRADAR_TEMPORARY_GRANTS: "' + part + '" is not what=number')
    out[key] = n
  }
  return out
}

export class ApplicationError extends Error {}

export function createApplications({ file = '', now = () => new Date(), temporary = TEMPORARY, perDay = PER_DAY } = {}) {
  let memory = { applications: [] }
  let queue = Promise.resolve()
  const today = () => now().toISOString().slice(0, 10)
  async function load() {
    if (!file) return memory
    const data = await readFile(file, 'utf8').then(JSON.parse, error => { if (error.code === 'ENOENT') return null; throw error })
    return { applications: Array.isArray(data?.applications) ? data.applications : [] }
  }
  async function save(data) {
    if (!file) { memory = data; return }
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    const temporaryFile = file + '.' + process.pid + '.tmp'
    await writeFile(temporaryFile, JSON.stringify(data, null, 1) + '\n', { mode: 0o600 })
    await rename(temporaryFile, file)
  }
  const change = work => { const job = queue.then(async () => { const data = await load(); const out = await work(data); await save(data); return out }); queue = job.catch(() => {}); return job }
  const mine = (data, account) => data.applications.filter(a => a.account === account)
  const view = ({ account, ...rest }) => rest

  return {
    /** A new application of this account. Throws ApplicationError when it may not apply now. */
    apply(account, fields, { usage = null } = {}) {
      if (!account) throw new ApplicationError('sign_in')
      return change(data => {
        const own = mine(data, account)
        const open = own.find(a => a.what === fields.what && a.status === 'received')
        if (open) return { existing: view(open) }
        if (own.filter(a => a.created_at.slice(0, 10) === today()).length >= perDay) throw new ApplicationError('daily')
        const first = !own.some(a => a.what === fields.what)
        const amount = first ? temporary[fields.what] || 0 : 0
        const application = {
          id: 'ap_' + randomBytes(6).toString('hex'), account, ...fields, status: 'received', created_at: now().toISOString(),
          granted_now: amount ? { amount, on: today() } : null, approved: null, reply: '', decided_at: null, usage,
        }
        data.applications.push(application)
        return { application: view(application) }
      })
    },
    async list(account) {
      return mine(await load(), account).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(view)
    },
    /** The admin's decision: approved with an amount and an end date (YYYY-MM-DD, inclusive), or declined with a reply. */
    decide(id, { status, amount = null, until = null, reply = '' }) {
      if (!['approved', 'declined'].includes(status)) throw new Error('status is approved or declined')
      return change(data => {
        const found = data.applications.find(a => a.id === id)
        if (!found) throw new Error('No application ' + id)
        Object.assign(found, { status, reply, decided_at: now().toISOString(), approved: status === 'approved' ? { amount, until } : null })
        return view(found)
      })
    },
    /**
     * What this account may use today of a daily limit beyond the default: an approved amount still in
     * date replaces the default (the larger of the two counts), and today's temporary grant comes on top.
     */
    async dailyLimit(account, what, base) {
      if (!account) return base
      const own = mine(await load(), account).filter(a => a.what === what)
      const d = today()
      const approved = own.filter(a => a.approved && Number.isInteger(a.approved.amount) && (!a.approved.until || a.approved.until >= d)).map(a => a.approved.amount)
      const extra = own.filter(a => a.granted_now?.on === d).reduce((n, a) => n + a.granted_now.amount, 0)
      return Math.max(base, ...approved) + extra
    },
    /** Points granted (at once or approved) that the points ledger has not added yet; it marks them added. */
    pointsToAdd(account) {
      return change(data => {
        let total = 0
        for (const a of mine(data, account).filter(x => x.what === 'points')) {
          if (a.granted_now && !a.granted_now.added) { total += a.granted_now.amount; a.granted_now.added = true }
          if (a.approved && Number.isInteger(a.approved.amount) && !a.approved.added) { total += a.approved.amount; a.approved.added = true }
        }
        return total
      })
    },
    flush: () => queue,
  }
}
