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
// one-writer queue below, means each call sees what the ones before it left. A call cut off by
// a restart between the two steps keeps its price; that is the only way to pay for nothing.
//
// Kept under the state directory, beside entitlements.json:
//   points.json   { accounts: { <account>: { balance, granted, spent, calls, first, last } } }
// The whole file is rewritten on each charge, one writer at a time. That is fine for
// thousands of accounts; beyond that it wants a database (see the README).
import { jsonFile, SITE } from './auth.mjs'

export const GRANT = 1000

/**
 * What one successful call costs. Starting values (2026-12-28): looking something up is 1,
 * a search that reads and ranks across the collection is 2, code and side-by-side
 * comparison are 3. To be revisited once there is real usage to look at.
 */
export const COSTS = Object.freeze({
  list_datasets: 1, search_research: 1, get_record: 1, search_papers: 1, get_paper: 1, search_meetings: 1, whats_new: 1,
  aggregate_papers: 2, discover_papers: 2, related_papers: 2, topic_overview: 2,
  get_paper_code: 3, compare_papers: 3,
})
export const costOf = name => COSTS[name] ?? 1

/** Thrown before a tool runs when the account cannot pay for it. */
export class PointsError extends Error {
  constructor(cost, balance) {
    super('Not enough points: this call needs ' + cost + ' and the account has ' + balance + '. Points cannot be topped up yet; see ' + SITE + '/agent/. '
      + '积分不足：这次调用需要 ' + cost + ' 点，账号还剩 ' + balance + ' 点。目前还不能充值。')
    this.points = { cost, balance }
  }
}

export function pointsConfig(env = process.env) {
  const grant = env.FPR_POINTS_GRANT === undefined || env.FPR_POINTS_GRANT === '' ? GRANT : Number(env.FPR_POINTS_GRANT)
  if (!Number.isInteger(grant) || grant < 0) throw new Error('FPR_POINTS_GRANT must be a whole number, zero or above')
  return { grant }
}

/** The ledger. `stateDir` empty keeps it in memory (tests). */
export function createPoints({ stateDir = '', grant = GRANT, now = () => Date.now() } = {}) {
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

  return {
    grant,
    /** What the account has. Seeing an account for the first time gives it the gift. */
    balance: account => serial(async () => {
      const [data, entry, isNew] = await open(account)
      if (isNew) await file.write({ ...data, accounts: { ...data.accounts, [account]: entry } })
      return view(entry)
    }),
    /**
     * Takes the tool's price off the account before the tool runs. Throws PointsError, and takes
     * nothing, when the account cannot pay all of it. Returns { cost, balance }.
     */
    charge: (account, name) => serial(async () => {
      const [data, entry, isNew] = await open(account)
      const cost = costOf(name)
      if (entry.balance < cost) {
        if (isNew) await file.write({ ...data, accounts: { ...data.accounts, [account]: entry } })
        throw new PointsError(cost, entry.balance)
      }
      const next = { ...entry, balance: entry.balance - cost, spent: entry.spent + cost, calls: entry.calls + 1, last: stamp() }
      await file.write({ ...data, accounts: { ...data.accounts, [account]: next } })
      return { cost, balance: next.balance }
    }),
    /** Gives back what charge() took for a call that then failed. Never more than the account has spent. */
    refund: (account, cost) => serial(async () => {
      const [data, entry, isNew] = await open(account)
      const back = isNew ? 0 : Math.max(0, Math.min(cost, entry.spent))
      if (!back) return view(entry)
      const next = { ...entry, balance: entry.balance + back, spent: entry.spent - back, calls: Math.max(0, entry.calls - 1) }
      await file.write({ ...data, accounts: { ...data.accounts, [account]: next } })
      return view(next)
    }),
    flush: () => writing,
  }
}
