// What the account service counts about sign-in, for the admin dashboard and for alerts (12-30):
//
//   - today's verification-code mail, counted the way the mailbox counts it. Feishu's mail service limits each
//     mailbox to a number of different outside recipients a day, reset at 0:00 UTC (8:00 Beijing time), so the
//     day here is the UTC day and an address mailed twice today counts once;
//   - each hour of the last two days: codes mailed, refused and why, codes checked, sign-ins and new accounts;
//   - whether the mail service itself seems to be failing: several different addresses refused in a short
//     time with nothing delivered in between is the mailbox, not the readers.
//
// Kept in memory and written to one file in the state directory (signup-stats.json), so a restart neither
// forgets today's count nor lets the day's limit start again. Addresses are kept only as short hashes.
import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'

const HOUR = 3600_000
export const KEEP_HOURS = 48
// Several different addresses failing within this window, none delivered since the first: the mail service.
export const MAILER_WINDOW = 10 * 60_000, MAILER_FAILURES = 5
// Why a code was not mailed (the reason recorded with each refusal).
// login_service: the login service's own limit (it answered 429).
export const LIMIT_REASONS = ['email_minute', 'email_hour', 'address_hour', 'requests_minute', 'day_full', 'login_service']

export const mailDay = at => new Date(at).toISOString().slice(0, 10)
export const nextReset = at => { const d = new Date(at); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) }
const hourOf = at => new Date(Math.floor(at / HOUR) * HOUR).toISOString().slice(0, 13) + ':00Z'
const hashOf = email => createHash('sha256').update(String(email)).digest('hex').slice(0, 16)
const emptyHour = () => ({ sent: 0, resent: 0, rejected: 0, failed: 0, limited: {}, verified: 0, wrong: 0, signin: 0, signup: 0 })

export function signupStats({ file = '', now = () => Date.now(), limit = 150 } = {}) {
  let state = { day: mailDay(now()), recipients: [], mails: 0, hours: {} }
  if (file) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'))
      if (saved && typeof saved === 'object') state = { day: String(saved.day || state.day), recipients: Array.isArray(saved.recipients) ? saved.recipients.map(String) : [],
        mails: Number.isSafeInteger(saved.mails) ? saved.mails : 0, hours: saved.hours && typeof saved.hours === 'object' ? saved.hours : {} }
    } catch (error) { if (error.code !== 'ENOENT') console.error('signup stats could not be read, starting afresh: ' + (error?.message || error)) }
  }
  let recipients = new Set(state.recipients)
  const failures = []   // [{ at, who }] of the last MAILER_WINDOW, cleared by a delivery
  let mailer = null      // { since } while the mail service seems to be failing

  function roll() {
    const day = mailDay(now())
    if (day !== state.day) { state.day = day; state.mails = 0; recipients = new Set() }
    const oldest = hourOf(now() - (KEEP_HOURS - 1) * HOUR)
    for (const key of Object.keys(state.hours)) if (key < oldest) delete state.hours[key]
  }
  const hour = () => { roll(); return (state.hours[hourOf(now())] ||= emptyHour()) }
  // A suspicion with no delivery to clear it lasts until the mailbox's day ends, six hours at most.
  const suspect = () => { if (mailer && (now() - mailer.since > 6 * HOUR || mailDay(mailer.since) !== mailDay(now()))) mailer = null; return mailer }

  // Written at most once a second, one write at a time, through a temporary file.
  let timer = null, writing = Promise.resolve()
  function save() {
    if (!file || timer) return
    timer = setTimeout(() => { timer = null; writing = writing.then(write, write) }, 1000)
    timer.unref?.()
  }
  async function write() {
    const body = JSON.stringify({ day: state.day, recipients: [...recipients], mails: state.mails, hours: state.hours })
    try {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      await writeFile(file + '.tmp', body + '\n', { mode: 0o600 })
      await rename(file + '.tmp', file)
    } catch (error) { console.error('signup stats could not be saved: ' + (error?.message || error)) }
  }

  return {
    limit,
    /** Whether a code to this address would be a new recipient today, and whether the day's limit leaves room for one. */
    room(email) { roll(); return recipients.has(hashOf(email)) || recipients.size < limit },
    today() { roll(); return recipients.size },
    sent(email) {
      const h = hour()
      const who = hashOf(email)
      if (recipients.has(who)) h.resent++; else { h.sent++; recipients.add(who) }
      state.mails++
      failures.length = 0
      mailer = null
      save()
    },
    /** A refusal by our own limits. */
    limited(reason) { const h = hour(); h.limited[reason] = (h.limited[reason] || 0) + 1; save() },
    /**
     * The mail service did not deliver: 'rejected' (it said the address takes no mail) or 'failed'. True when that
     * makes the mail service itself suspect (MAILER_FAILURES different addresses in MAILER_WINDOW, none delivered).
     */
    undelivered(email, kind) {
      const h = hour()
      h[kind === 'rejected' ? 'rejected' : 'failed']++
      save()
      const at = now(), who = hashOf(email)
      while (failures.length && failures[0].at < at - MAILER_WINDOW) failures.shift()
      failures.push({ at, who })
      if (!mailer && new Set(failures.map(f => f.who)).size >= MAILER_FAILURES) mailer = { since: at }
      return Boolean(mailer)
    },
    /** The mail service said, in so many words, that it has sent too much. */
    mailerFull() { mailer ||= { since: now() } },
    /** Different addresses not delivered in the last MAILER_WINDOW. */
    failing() { const at = now(); return new Set(failures.filter(f => f.at >= at - MAILER_WINDOW).map(f => f.who)).size },
    count(name) { const h = hour(); h[name] = (h[name] || 0) + 1; save() },
    limitedThisHour() { const h = hour(); return Object.values(h.limited).reduce((a, b) => a + b, 0) },
    /** What GET /admin/stats answers: oldest hour first, empty hours included. */
    view() {
      roll()
      const at = now(), hours = []
      for (let i = KEEP_HOURS - 1; i >= 0; i--) { const key = hourOf(at - i * HOUR); hours.push({ hour: key, ...emptyHour(), ...state.hours[key] }) }
      return { day: state.day, recipients: recipients.size, mails: state.mails, limit, resets_at: new Date(nextReset(at)).toISOString(),
        mailer: suspect() ? { suspect: true, since: new Date(mailer.since).toISOString() } : { suspect: false }, hours }
    },
    /** Waits for the last write (tests, and a stop). */
    async flush() { if (timer) { clearTimeout(timer); timer = null; writing = writing.then(write, write) } await writing },
  }
}

/** One alert of each kind an hour at most; the text is made here from numbers, never passed through. */
export const ALERT_KINDS = {
  quota_80: v => `验证码今天已发给 ${v.value} 个邮箱，到了上限 ${v.limit} 的八成。北京时间早上 8 点清零。`,
  quota_full: v => `验证码今天已发满 ${v.limit} 个邮箱，新读者要等北京时间早上 8 点后才能注册。要提高上限，改新加坡账号服务的 FPR_ACCOUNT_MAILS_PER_DAY；发信邮箱自己的额度不够时，先换发信服务。`,
  mailer: v => v.full ? '验证码邮件发不出去：发信邮箱回话说已到发信额度。今天新读者收不到验证码，北京时间早上 8 点后恢复；等不了就换发信服务。'
    : `验证码邮件疑似发不出去：${v.window || 10} 分钟内 ${v.value} 个不同邮箱都没发成，其间一封也没发出。可能是飞书发信邮箱到了当天额度，或者发信设置出了问题。`,
  limited_many: v => `这一小时已有 ${v.value} 次要验证码被限额挡住。如果是活动现场多人共用一个网络，可调大 FPR_ACCOUNT_CODES_PER_ADDRESS_HOUR。`,
  gz_connections: v => `广州网站服务器连接数 ${v.value}，已到上限 ${v.limit} 的 ${Math.round(100 * v.value / Math.max(1, v.limit))}%。`,
  gz_not_enough: v => `广州网站服务器 nginx 近 ${v.window || 5} 分钟报了 ${v.value} 次「连接数不够用」，有读者会打不开页面。`,
  gz_5xx: v => `广州网站服务器近 ${v.window || 5} 分钟有 ${v.value} 次服务器错误（5xx）。`,
  gz_load: v => `广州网站服务器负载 ${v.value}，CPU ${v.limit} 核，已超过 2 倍。`,
}
export function alerter(notify, { now = () => Date.now(), every = HOUR } = {}) {
  const last = new Map()
  return (kind, values = {}) => {
    if (!Object.hasOwn(ALERT_KINDS, kind)) return false
    const make = ALERT_KINDS[kind]
    if (last.has(kind) && now() - last.get(kind) < every) return false
    last.set(kind, now())
    notify('提醒｜注册与服务器\n' + make(values))   // not awaited: nobody waits for Feishu
    return true
  }
}
