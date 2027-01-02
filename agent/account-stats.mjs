// What the account service counts about sign-in, for the admin dashboard and for alerts (12-30):
//
//   - today's verification-code mail, counted the way the mailbox counts it. Feishu's mail service limits each
//     mailbox to a number of different outside recipients a day, reset at 0:00 UTC (8:00 Beijing time), so the
//     day here is the UTC day and an address mailed twice today counts once;
//   - each hour of the last two days: codes mailed, refused and why, codes checked, sign-ins and new accounts;
//   - whether the mail service itself seems to be failing: several different addresses refused in a short
//     time with nothing delivered in between is the mailbox, not the readers;
//   - the codes Logto's own sign-in page mailed today (AI clients sign in there), read from Logto's log every few
//     minutes: they go out through the same mailbox, so they use the same day's limit (12-31).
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
// login_service: the login service's own limit (it answered 429). mail_busy: too many codes going out at once.
export const LIMIT_REASONS = ['email_minute', 'email_hour', 'address_hour', 'requests_minute', 'day_full', 'login_service', 'mail_busy']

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
  let logto = null       // { day, n, at, ok }: codes Logto's sign-in page mailed on that UTC day, last read at
  const logtoToday = () => (logto && logto.day === mailDay(now()) ? logto.n : 0)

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
    room(email) { roll(); return recipients.has(hashOf(email)) || recipients.size + logtoToday() < limit },
    /** Today's recipients, ours and Logto's sign-in page's together: what the day's limit is checked against. */
    today() { roll(); return recipients.size + logtoToday() },
    /** What Logto's log says its sign-in page mailed today; null when the log could not be read (the last number stays). */
    logtoPage(n) {
      const at = now(), day = mailDay(at)
      if (Number.isSafeInteger(n) && n >= 0) logto = { day, n, at, ok: true }
      else logto = logto && logto.day === day ? { ...logto, ok: false, failedAt: at } : { day, n: 0, at: null, ok: false, failedAt: at }
    },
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
    /** Refusals by our limits this hour; waiting too long to be mailed is the crowd, not a limit, and has its own alert. */
    limitedThisHour() { const h = hour(); return Object.entries(h.limited).reduce((a, [k, n]) => a + (k === 'mail_busy' ? 0 : n), 0) },
    hourCount(reason) { return hour().limited[reason] || 0 },
    /** What GET /admin/stats answers: oldest hour first, empty hours included. */
    view() {
      roll()
      const at = now(), hours = []
      for (let i = KEEP_HOURS - 1; i >= 0; i--) { const key = hourOf(at - i * HOUR); hours.push({ hour: key, ...emptyHour(), ...state.hours[key] }) }
      const page = logto && logto.day === state.day ? logto : null
      return { day: state.day, recipients: recipients.size + logtoToday(), site: recipients.size, mails: state.mails, limit, resets_at: new Date(nextReset(at)).toISOString(),
        logto_page: page ? { n: page.n, ok: page.ok, at: page.at ? new Date(page.at).toISOString() : null } : { n: 0, ok: false, at: null },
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
  gz_bandwidth: v => `广州网站服务器出网带宽 ${v.value} Mbit/s，已到上限 ${v.limit} Mbit/s 的 ${Math.round(100 * v.value / Math.max(1, v.limit))}%，读者打开页面会变慢。`,
  gz_probe: v => `广州网站服务器近 ${v.window || 60} 分钟有 ${v.value} 次可疑试探：有程序在请求后台接口，或者用 ../ 这类写法找不该公开的文件。请求都被挡住了也会提醒；细节看 reports/site-issues 的做法去查访问日志。`,
  password_guess: v => `有人在猜密码：同一个网络一分钟内输错 ${v.value} 次密码，已让它等一等再试。`,
  signup_repeat: v => `同一个网络今天已注册 ${v.value} 个账号。活动现场多人共用网络是正常的；不是的话，可能有人在批量注册。`,
  account_errors: v => `账号服务近 ${v.window || 5} 分钟有 ${v.value} 次请求在服务内部出错，读者可能登录不了或收不到验证码。刚换过新版的话，先切回上一版；原因看新加坡 journalctl -u finpaperradar-account-prod 里的 account request failed。`,
  disposable_off: () => '临时邮箱名单读不到，临时邮箱暂时挡不住；注册和登录照常。多半是部署包里缺 agent/disposable-domains.txt。',
  mail_busy: v => `这一小时已有 ${v.value} 个读者因为同时要验证码的人太多、排队超过 ${v.window || 10} 秒没发出。发信本身没坏；人一直这么多，可调大新加坡账号服务的 FPR_ACCOUNT_SEND_CONCURRENCY。`,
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

/**
 * At most `size` code mails going out at once; the rest wait their turn, `wait` ms at most, then are refused
 * with mail_busy (12-31). Each code takes Logto one SMTP connection of one to five seconds; a crowd pressing
 * "send" in the same minute would otherwise open dozens at once, and how many the mailbox takes is not known.
 */
export function sendQueue(size = 4, wait = 10_000) {
  let running = 0
  const waiting = []
  function next() {
    running--
    const turn = waiting.shift()
    if (turn) { clearTimeout(turn.timer); running++; turn.go() }
  }
  return {
    get running() { return running },
    get waiting() { return waiting.length },
    size,
    async run(job) {
      if (running >= size) {
        await new Promise((go, stop) => {
          const turn = { go, timer: null }
          turn.timer = setTimeout(() => { waiting.splice(waiting.indexOf(turn), 1); stop(Object.assign(new Error('mail_busy'), { busy: true })) }, wait)
          turn.timer.unref?.()
          waiting.push(turn)
        })
      } else running++
      try { return await job() } finally { next() }
    },
  }
}

/**
 * Feishu's group bots take five messages a second and a hundred a minute; past that a message is dropped. Sends one
 * every `gap` ms; when more than `backlog` wait, the extra ones become one line saying how many there were (12-31).
 */
export function pacedNotifier(send, { gap = 300, backlog = 20 } = {}) {
  const queue = []
  let extra = 0, busy = false
  async function drain() {
    if (busy) return
    busy = true
    try {
      while (queue.length || extra) {
        let item
        if (queue.length) item = queue.shift()
        else { item = { text: `另有 ${extra} 条通知因为太密集没有逐条发，详细见后台看板。`, done: () => {} }; extra = 0 }
        let ok = false
        try { ok = await send(item.text) } catch { ok = false }
        item.done(ok)
        if (queue.length || extra) await new Promise(go => { const t = setTimeout(go, gap); t.unref?.() })
      }
    } finally { busy = false }
  }
  return text => {
    if (queue.length >= backlog) { extra++; drain(); return Promise.resolve(false) }
    return new Promise(done => { queue.push({ text, done }); drain() })
  }
}
