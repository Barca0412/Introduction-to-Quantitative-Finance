// Points: what a signed-in account spends when it calls a tool on the hosted endpoint.
//
// Every account starts with a gift (1000 unless FPR_POINTS_GRANT says otherwise), given the
// first time the account is seen here. A call that succeeds costs the tool's price; a call
// that fails costs nothing. An account without enough left is told so before the tool runs.
// There is no way to buy points yet.
//
// The price is taken before the tool runs and given back when the tool fails (12-30). Checking
// first and taking afterwards let calls that arrived together all pass the check on the same
// last points: with 3 left, ten calls at once ran eight tools for 3 points. Taking first, in the
// one-writer queue below, means each call sees what the ones before it left.
//
// A call is three steps (12-31), each one write of the file:
//   reserve  takes the price and notes the call under `pending`, in the same write;
//   commit   the tool answered: the note is dropped (and a list priced by its rows is settled);
//   cancel   the tool failed: the price is given back and the note dropped, in the same write.
// A call the service did not live to finish (killed, out of memory) leaves its note. When the
// service starts, recover() gives every such call its price back, once: giving back and dropping
// the note are one write, so being cut off again in the middle of it cannot give back twice. A
// call that was committed has no note and is never given back, also when its answer did not
// reach the caller: the ledger cannot know whether it did, and the caller asking again is a new
// call. commit is written before the answer is sent, so a call cut off before commit never
// reached the caller with an answer. One service writes the file: a note still there at the
// start can only be a call of the service that ran before.
// A list priced by its rows is reserved at the tool's price and settled once the rows are
// counted; only that difference can fall short when the balance is at its end.
//
// Kept under the state directory, beside entitlements.json:
//   points.json   { accounts: { <account>: { balance, granted, spent, calls, first, last } },
//                   pending:  { <call id>: { account, cost, tool, at } } }   (pending only while calls run)
// A file without `pending` (written before 12-31) is read as having none; the accounts are kept
// as they were. The whole file is rewritten at each step, one writer at a time. That is fine for
// thousands of accounts; beyond that it wants a database (see the README).
import { randomUUID } from 'node:crypto'
import { jsonFile, SITE } from './auth.mjs'
import { APPLY_HINT } from './queries.mjs'

export const GRANT = 1000

/**
 * What one successful call costs. Starting values (2026-12-28): looking something up is 1,
 * a search that reads and ranks across the collection is 2, code and side-by-side
 * comparison are 3. To be revisited once there is real usage to look at.
 * Top-journal search and a top-journal paper are 1 each (12-28, 12-29); checking the paper index is 1;
 * reporting a missing paper and applying for more are free (12-29), so they work with no points left.
 * Listing a whole conference year costs by rows instead (queries.mjs pointsFor).
 */
export const COSTS = Object.freeze({
  list_datasets: 1, search_research: 1, get_record: 1, search_papers: 1, get_paper: 1, search_meetings: 1, whats_new: 1,
  aggregate_papers: 2, discover_papers: 2, related_papers: 2, topic_overview: 2,
  get_paper_code: 3, compare_papers: 3,
  search_journal_papers: 1, get_journal_paper: 1, check_papers: 1,
  report_gap: 0, request_quota: 0,
})
export const costOf = name => COSTS[name] ?? 1

/** Thrown before a tool runs when the account cannot pay for it. */
export class PointsError extends Error {
  constructor(cost, balance) {
    super('Not enough points: this call needs ' + cost + ' and the account has ' + balance + '. Points cannot be topped up yet; see ' + SITE + '/agent/. '
      + '积分不足：这次调用需要 ' + cost + ' 点，账号还剩 ' + balance + ' 点。目前还不能充值。 ' + APPLY_HINT)
    this.points = { cost, balance }
  }
}

export function pointsConfig(env = process.env) {
  const grant = env.FPR_POINTS_GRANT === undefined || env.FPR_POINTS_GRANT === '' ? GRANT : Number(env.FPR_POINTS_GRANT)
  if (!Number.isInteger(grant) || grant < 0) throw new Error('FPR_POINTS_GRANT must be a whole number, zero or above')
  return { grant }
}

/** The ledger. `stateDir` empty keeps it in memory (tests). */
export function createPoints({ stateDir = '', grant = GRANT, now = () => Date.now(), log = console.error, retry = 60 * 1000 } = {}) {
  const file = jsonFile(stateDir, 'points.json', () => ({ accounts: {} }))
  let writing = Promise.resolve()
  const serial = job => { const run = writing.then(job, job); writing = run.catch(() => {}); return run }
  const stamp = () => new Date(now()).toISOString()
  const view = entry => ({ balance: entry.balance, granted: entry.granted, spent: entry.spent, calls: entry.calls })

  /** The account's entry, made with the gift when it is not there yet. Returns [data, entry, isNew]. */
  async function open(account) {
    const data = await file.read()
    const found = data.accounts?.[account]
    if (found) return [data, found, false]
    return [data, { balance: grant, granted: grant, spent: 0, calls: 0, first: stamp(), last: null }, true]
  }
  const pendingOf = data => data.pending || {}
  /** The file with these accounts and these calls still open; no `pending` at all when none is. */
  const next = (data, accounts, pending) => {
    const { pending: _, ...rest } = data
    return { ...rest, accounts, ...(Object.keys(pending).length && { pending }) }
  }
  /** An entry with a call's price given back. Never more than the account has spent. A free call took nothing, but was counted. */
  const givenBack = (entry, cost) => {
    const back = Math.max(0, Math.min(cost, entry.spent))
    return { ...entry, balance: entry.balance + back, spent: entry.spent - back, calls: Math.max(0, entry.calls - 1) }
  }
  /** Gives back these open calls, in one write. Returns the calls given back. */
  const giveBack = ids => serial(async () => {
    const data = await file.read()
    const pending = { ...pendingOf(data) }, accounts = { ...data.accounts }, done = []
    for (const id of ids) {
      const hold = pending[id]
      if (!hold) continue
      if (accounts[hold.account]) accounts[hold.account] = givenBack(accounts[hold.account], hold.cost)
      delete pending[id]
      done.push({ id, ...hold })
    }
    if (done.length) await file.write(next(data, accounts, pending))
    return done
  })
  // The calls found open when the service started: the ones recover() gives back, and nothing else.
  let stale = null, timer = null

  return {
    grant,
    /** What the account has. Seeing an account for the first time gives it the gift. */
    balance: account => serial(async () => {
      const [data, entry, isNew] = await open(account)
      if (isNew) await file.write({ ...data, accounts: { ...data.accounts, [account]: entry } })
      return view(entry)
    }),
    /**
     * Takes a price off the account at once, with nothing to follow (a file download: file-quota.mjs).
     * Throws PointsError, and takes nothing, when the account cannot pay all of it. Returns { cost, balance }.
     */
    charge: (account, name, cost = costOf(name)) => serial(async () => {
      const [data, entry, isNew] = await open(account)
      if (entry.balance < cost) {
        if (isNew) await file.write({ ...data, accounts: { ...data.accounts, [account]: entry } })
        throw new PointsError(cost, entry.balance)
      }
      const next = { ...entry, balance: entry.balance - cost, spent: entry.spent + cost, calls: entry.calls + 1, last: stamp() }
      await file.write({ ...data, accounts: { ...data.accounts, [account]: next } })
      return { cost, balance: next.balance }
    }),
    /** Adds points the platform granted (request_quota): to the balance and to what was given. */
    add: (account, amount) => serial(async () => {
      const [data, entry] = await open(account)
      const next = { ...entry, balance: entry.balance + amount, granted: entry.granted + amount }
      await file.write({ ...data, accounts: { ...data.accounts, [account]: next } })
      return view(next)
    }),
    /**
     * Takes the tool's price before the tool runs and notes the call as open, in one write. Throws
     * PointsError, and takes nothing, when the account cannot pay all of it. Returns { id, cost, balance }.
     * A call made in private mode is noted without the tool's name.
     */
    reserve: (account, name, { cost = costOf(name), isPrivate = false } = {}) => serial(async () => {
      const [data, entry, isNew] = await open(account)
      if (entry.balance < cost) {
        if (isNew) await file.write({ ...data, accounts: { ...data.accounts, [account]: entry } })
        throw new PointsError(cost, entry.balance)
      }
      const id = randomUUID()
      const taken = { ...entry, balance: entry.balance - cost, spent: entry.spent + cost, calls: entry.calls + 1, last: stamp() }
      const hold = { account, cost, ...(isPrivate ? { private: true } : { tool: name }), at: stamp() }
      await file.write(next(data, { ...data.accounts, [account]: taken }, { ...pendingOf(data), [id]: hold }))
      return { id, cost, balance: taken.balance }
    }),
    /**
     * The call answered: it is no longer open. `price` is what it comes to when that is known only
     * from its answer (a whole-conference list, by rows): more is taken as far as the balance goes,
     * since the answer is already made; less is given back. Returns { cost, balance }, or null when
     * the call is not open (it was given back already).
     */
    commit: (id, price) => serial(async () => {
      const data = await file.read()
      const { [id]: hold, ...pending } = pendingOf(data)
      const entry = hold && data.accounts?.[hold.account]
      if (!entry) return null
      const more = price === undefined ? 0 : price > hold.cost ? Math.min(price - hold.cost, entry.balance) : -Math.min(hold.cost - price, entry.spent)
      const settled = { ...entry, balance: entry.balance - more, spent: entry.spent + more }
      await file.write(next(data, { ...data.accounts, [hold.account]: settled }, pending))
      return { cost: hold.cost + more, balance: settled.balance }
    }),
    /** The call failed: its price is given back and it is no longer open. Does nothing for a call that is not open. */
    cancel: async id => (await giveBack([id])).length > 0,
    /** How many calls are open. */
    pending: () => serial(async () => Object.keys(pendingOf(await file.read())).length),
    /**
     * At the start of the service: gives back the calls the service before this one left open.
     * `report` is told which (to log them). If the file cannot be written, the service starts all
     * the same and this is tried again every minute, for those calls only, until it is done.
     * Returns { calls, points, waiting }.
     */
    async recover({ report = () => {} } = {}) {
      if (stale === null) stale = await serial(async () => Object.keys(pendingOf(await file.read())))
      const waiting = stale
      if (!waiting.length) return { calls: 0, points: 0, waiting: 0 }
      try {
        const done = await giveBack(waiting)
        stale = []
        if (done.length) report(done)
        return { calls: done.length, points: done.reduce((sum, hold) => sum + hold.cost, 0), waiting: 0 }
      } catch (error) {
        log('points: ' + waiting.length + ' unsettled call(s) of the service before could not be given back (' + error.message + '); trying again in ' + Math.round(retry / 1000) + ' s')
        timer = setTimeout(() => this.recover({ report }).catch(() => {}), retry)
        timer.unref?.()
        return { calls: 0, points: 0, waiting: waiting.length }
      }
    },
    /** At a stop, once no call is running: gives back whatever is still open. Returns how many were. */
    async close() {
      clearTimeout(timer)
      const left = await serial(async () => Object.keys(pendingOf(await file.read())))
      return (await giveBack(left)).length
    },
    flush: () => writing,
  }
}
