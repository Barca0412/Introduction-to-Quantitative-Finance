// 会议、征稿与竞赛（/events/）的日程逻辑：校验 data/events/events.json，展开成一个个时间节点，
// 换算北京时间，生成 .ics 日历。页面（EventsPage.vue）、构建（config.ts 的 buildEnd）和测试共用这一份。
// 时区换算、生成 .ics，以及领域、核对日期和「按往年预计」的处理。
//
// 数据约定：
// - 截稿时刻按官网原文的时区填写：when 写 "2027-01-22T23:59"，zone 写 IANA 时区或 "AoE"；
//   官网只写日期、没写时刻的，when 只写日期，不填 zone，页面照原样只显示日期。
// - status 为 official（官网已公布）或 estimate（官网还没公布，按上一届推算，basis 写上一届的官网页面）。
//   按往年预计的节点页面上只写月份，不进 .ics，也不进「接下来 30 天」的倒计时。
// - 查不到也推不出的节点写进 pending，页面上显示「未确认」。

export const fields = {
  finance: ['金融学', 'Finance'],
  cs: ['计算机', 'Computer science'],
  aifin: ['AI × 金融', 'AI × finance'],
}
export const types = {
  conference: ['学术会议', 'Conference'],
  workshop: ['专题研讨会', 'Workshop'],
  competition: ['竞赛', 'Competition'],
}
export const moments = {
  abstract: ['摘要截止', 'Abstract deadline'], paper: ['论文截稿', 'Paper deadline'], open: ['开放报名', 'Registration opens'],
  register: ['报名截止', 'Registration deadline'], entry: ['作品提交截止', 'Entry deadline'],
  final: ['决赛作品截止', 'Final-round deadline'], meeting: ['举办', 'Event dates'],
}
// 筛选用的三类节点：截稿、报名、举办
export const stages = { deadline: ['截稿', 'Deadlines'], registration: ['报名', 'Registration'], meeting: ['举办', 'Event dates'] }
export const stageOf = (kind) => (kind === 'meeting' ? 'meeting' : /^(?:open|register)$/.test(kind) ? 'registration' : 'deadline')
export const statuses = { official: ['官方已公布', 'Officially announced'], estimate: ['按往年预计', 'Estimated from past years'] }

const day = 86400000
const format = (time) => new Date(time).toISOString().slice(0, 10)
const offsetDate = (date, n) => format(Date.parse(date.slice(0, 10) + 'T00:00:00Z') + n * day)
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && format(Date.parse(s)) === s
const isUrl = (s) => typeof s === 'string' && /^https:\/\/[^\s]+$/.test(s)
const isPair = (x) => Array.isArray(x) && x.length === 2 && x.every((s) => typeof s === 'string' && s.trim())

function localPart(ms, zone) {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const parts = Object.fromEntries(formatter.formatToParts(new Date(ms)).map((p) => [p.type, p.value]))
  return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute
}

// 官网时区里的一个时刻 → UTC 毫秒。只写日期的按 UTC 零点记，只用来排序和分月。
export function instant(when, zone) {
  if (!/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d)?$/.test(when) || !isDate(when.slice(0, 10)))
    throw new Error('Invalid calendar date ' + when)
  if (!when.includes('T')) return Date.parse(when + 'T00:00:00Z')
  if (!zone) throw new Error('A timed event needs an IANA zone or AoE')
  const wall = Date.parse(when + ':00Z')
  if (zone === 'AoE') return wall + 12 * 3600000
  let ms = wall
  for (let i = 0; i < 3; i++) ms += wall - Date.parse(localPart(ms, zone) + ':00Z')
  if (localPart(ms, zone) !== when) throw new Error('Invalid local time for ' + zone)
  return ms
}
// 官网原文的时刻，或换算成北京时间；只写日期的原样返回。
export function display(when, zone, beijing = false) {
  if (!when.includes('T')) return when
  return (beijing ? localPart(instant(when, zone), 'Asia/Shanghai') : when).replace('T', ' ')
}
// 时区的说明：AoE 写明是 UTC−12；其他写 UTC 偏移，常见的再加地名。
const ZONE_NAMES = {
  'America/Los_Angeles': ['美国太平洋时间', 'Pacific Time'], 'America/New_York': ['美国东部时间', 'Eastern Time'],
  'America/Chicago': ['美国中部时间', 'Central Time'], 'America/Toronto': ['多伦多时间', 'Toronto time'],
  'Europe/London': ['伦敦时间', 'London time'], 'Europe/Paris': ['巴黎时间', 'Paris time'], 'Europe/Berlin': ['柏林时间', 'Berlin time'],
  'Asia/Shanghai': ['北京时间', 'Beijing time'], 'Asia/Singapore': ['新加坡时间', 'Singapore time'], 'Asia/Hong_Kong': ['香港时间', 'Hong Kong time'],
  'Asia/Tokyo': ['东京时间', 'Tokyo time'], UTC: ['UTC', 'UTC'],
}
export function utcOffset(when, zone) {
  if (zone === 'AoE') return 'UTC−12'
  const minutes = Math.round((Date.parse(when + ':00Z') - instant(when, zone)) / 60000)
  if (!minutes) return 'UTC'
  const h = Math.floor(Math.abs(minutes) / 60), m = Math.abs(minutes) % 60
  return 'UTC' + (minutes < 0 ? '−' : '+') + h + (m ? ':' + String(m).padStart(2, '0') : '')
}
export function zoneLabel(when, zone, lang = 0) {
  if (zone === 'AoE') return lang ? 'AoE (UTC−12)' : 'AoE（UTC−12）'
  const name = ZONE_NAMES[zone]?.[lang]
  const offset = utcOffset(when, zone)
  if (name === 'UTC') return 'UTC'
  return name ? (lang ? `${name} (${offset})` : `${name}（${offset}）`) : (lang ? `${zone} (${offset})` : `${zone}（${offset}）`)
}

// 北京时间的日期（YYYY-MM-DD），用来分月、判断今天
export const beijingDate = (ms) => localPart(ms, 'Asia/Shanghai').slice(0, 10)

export function timeline(input) {
  const keys = new Set()
  const events = new Set()
  for (const e of input.rows) {
    if (!/^[a-z0-9-]+$/.test(e.id) || events.has(e.id) || !(e.dates.length || e.pending?.length) ||
      [e.source, e.registration, e.call].filter(Boolean).some((s) => !isUrl(s)) || !e.source)
      throw new Error('Check event source or ID ' + e.id)
    if (!Object.hasOwn(fields, e.field) || !Object.hasOwn(types, e.type) || !isPair(e.title) || !isDate(e.checked) || !e.host)
      throw new Error('Check field, type, title, host or checked date of ' + e.id)
    for (const p of e.pending || []) if (!Object.hasOwn(moments, p.kind) || (p.note && !isPair(p.note))) throw new Error('Check pending of ' + e.id)
    events.add(e.id)
  }
  return input.rows.flatMap((event) => event.dates.map((d) => {
    const id = event.id + '-' + (d.id || d.kind)
    const status = d.status || 'official'
    if (!/^[a-z0-9-]+$/.test(id) || keys.has(id) || !Object.hasOwn(moments, d.kind) || !Object.hasOwn(statuses, status) ||
      (status === 'estimate' && (!isUrl(d.basis) || d.when.includes('T'))) || (d.end && d.end.includes('T') !== d.when.includes('T')) ||
      (d.note && !isPair(d.note)) || !Number.isSafeInteger(d.sequence ?? 0) || (d.sequence ?? 0) < 0) throw new Error('Check event ' + id)
    keys.add(id)
    const start = instant(d.when, d.zone), end = d.end ? instant(d.end, d.zone) : start
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) throw new Error('Check dates for ' + id)
    const node = { ...d, id, status, event, start, end, endLabel: d.end || d.when }
    // 排序按北京时间：先比日期；同一天里带时刻的按时刻，只写日期的排在当天最后
    node.order = d.when.includes('T') ? localPart(start, 'Asia/Shanghai') : d.when + 'T99'
    return node
  })).sort((a, b) => a.order.localeCompare(b.order) || a.id.localeCompare(b.id))
}

// 节点在北京时间里的开始和结束日期。只写日期的节点就是原文日期。
export const startDay = (r) => (r.when.includes('T') ? beijingDate(r.start) : r.when)
export const endDay = (r) => (r.endLabel.includes('T') ? beijingDate(r.end) : r.endLabel)
// 还没过去：带时刻的看时刻；只写日期的，北京时间的今天还没过完这一天就算没过去。
export const upcoming = (r, now) => (r.when.includes('T') ? r.end >= now : endDay(r) >= beijingDate(now))
// 正在进行（举办期间）
export const ongoing = (r, now) => r.kind === 'meeting' && startDay(r) <= beijingDate(now) && upcoming(r, now)

// 接下来 N 天里的官方节点（含正在举办的），按时间排。
export function soon(nodes, now, days = 30) {
  const today = beijingDate(now)
  const last = offsetDate(today, days)
  return nodes.filter((r) => r.status === 'official' && upcoming(r, now) && startDay(r) <= last)
}

// 倒计时：带时刻的到分钟；只写日期的按北京时间的日历天数算。
export function countdown(r, now) {
  if (ongoing(r, now)) return { ongoing: true }
  if (r.when.includes('T')) {
    const left = Math.max(0, r.start - now)
    return { days: Math.floor(left / day), hours: Math.floor((left % day) / 3600000), minutes: Math.floor((left % 3600000) / 60000), timed: true }
  }
  return { days: Math.round((Date.parse(r.when) - Date.parse(beijingDate(now))) / day), timed: false }
}

// 从 now 所在月份起的 n 个月（北京时间），'YYYY-MM'
export function monthsFrom(now, n = 12) {
  const [y, m] = beijingDate(now).split('-').map(Number)
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 + i, 1))
    return d.toISOString().slice(0, 7)
  })
}

const escape = (s) => String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, (m) => '\\' + m)
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const encodeLine = (s) => {
  const enc = new TextEncoder()
  let length = 0, result = ''
  for (const letter of s) {
    const n = enc.encode(letter).length
    if (length + n > 75) { result += '\r\n '; length = 1 }
    length += n
    result += letter
  }
  return result
}
// 节点的原文链接：报名节点用报名页，截稿节点用征稿页，其余用官网日程页。
export function eventSource(row) {
  return (/^(?:open|register)$/.test(row.kind) ? row.event.registration : /^(?:abstract|paper)$/.test(row.kind) ? row.event.call : null) || row.event.source
}
// .ics：只收官方已公布的节点。UID 只由节点 ID 决定，和日期、语言无关，日期改了日历软件会更新原来那一条。
export function calendar(nodes, checked, lang = 0) {
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//quant.hfthnu.com//Events//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:' + escape(lang ? 'Conferences, calls & competitions · AI + Finance & Quant' : '会议、征稿与竞赛 · AI+金融与量化研究资源站'),
    'X-WR-TIMEZONE:Asia/Shanghai']
  for (const r of nodes) {
    if (r.status !== 'official') continue
    const source = eventSource(r)
    const zone = r.when.includes('T') ? (lang ? 'Organizer time: ' : '官网时间：') + display(r.when, r.zone) + ' ' + zoneLabel(r.when, r.zone, lang) : ''
    out.push('BEGIN:VEVENT', 'UID:' + r.id + '@quant.hfthnu.com', 'SEQUENCE:' + (r.sequence || 0),
      'DTSTAMP:' + stamp(Date.parse(checked + 'T00:00:00Z')),
      'STATUS:' + (r.cancelled ? 'CANCELLED' : 'CONFIRMED'),
      'SUMMARY:' + escape(moments[r.kind][lang] + ' · ' + r.event.title[lang]),
      'DESCRIPTION:' + escape([r.event.parent, r.event.host, zone, r.note?.[lang], source].filter(Boolean).join('\n')),
      'URL:' + source)
    if (r.kind === 'meeting' && r.event.location) out.push('LOCATION:' + escape(r.event.location))
    if (r.when.includes('T')) {
      out.push('DTSTART:' + stamp(r.start))
      if (r.end > r.start) out.push('DTEND:' + stamp(r.end))
    } else {
      out.push('DTSTART;VALUE=DATE:' + r.when.replace(/-/g, ''),
        'DTEND;VALUE=DATE:' + offsetDate(format(r.end), 1).replace(/-/g, ''))
    }
    out.push('END:VEVENT')
  }
  return out.concat('END:VCALENDAR').map(encodeLine).join('\r\n') + '\r\n'
}

// 日历文件在站内的路径（每种语言一份）
export const calendarPath = (code) => (code === 'zh' ? '/events/calendar.ics' : `/${code}/events/calendar.ics`)
