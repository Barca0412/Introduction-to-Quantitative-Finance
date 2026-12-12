// The radar's update line ("每天自动更新 · 上次更新 12 月 11 日 16:12（北京时间）· 最新论文
// 12 月 10 日"), shown on the home page, /arxiv/ and /arxiv/papers. It is written into the
// HTML at build time (scripts/site/paper_pages.mjs radarSnapshot), so readers without
// JavaScript and crawlers see when the radar last ran, and that a newest-paper date a few
// days back can be arXiv's own weekend or holiday rather than the site standing still.
//
// "Last updated" is manifest.source_last_updated: when the radar's own daily run finished.
// Not manifest.generated_at: other deployments (the news page) rebuild the manifest too, so
// generated_at moves even on days the radar failed. When the radar fails, the line stays at
// its last real run; it never claims more than that.
import { formatters, translate } from '../../i18n/core.mjs'

const HOUR = 3_600_000
const pad = (n) => String(n).padStart(2, '0')

/** source_last_updated as an ISO time in UTC ('…Z'); the pipeline writes naive ISO strings meaning UTC. '' when missing or unreadable. */
export function updatedAt(value) {
  const s = String(value || '').trim()
  if (!s) return ''
  const ms = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/i.test(s) ? s : `${s}Z`)
  return Number.isNaN(ms) ? '' : new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** A UTC time in Beijing time (UTC+8, no daylight saving): { date: 'YYYY-MM-DD', time: 'HH:MM', datetime: 'YYYY-MM-DDTHH:MM+08:00' }. */
export function beijing(iso) {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return null
  const d = new Date(ms + 8 * HOUR)
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  return { date, time, datetime: `${date}T${time}+08:00` }
}

/**
 * The part of manifest.arxiv_schedule the line needs: { level, next (Beijing date), short_zh, short_en },
 * or null when arXiv is on schedule, or when the expected next announcement is already past at `now`
 * (the build): the note was written by an earlier run and no longer holds.
 */
export function scheduleNote(schedule, now = new Date()) {
  if (!schedule?.level || !schedule.next_bj) return null
  const next = Date.parse(schedule.next_bj)
  if (Number.isNaN(next) || next <= now.getTime()) return null
  const note = { level: schedule.level, next: String(schedule.next_bj).slice(0, 10) }
  for (const key of ['short_zh', 'short_en']) if (schedule[key]) note[key] = schedule[key]
  return note
}

/**
 * The line as parts, in reading order: [{ text, datetime? }]. A part with `datetime` is a
 * <time> element. `status` is the build-time snapshot ({ updated, latest, schedule }).
 * Empty when there is no site data.
 */
export function statusParts(status, code) {
  if (!status) return []
  const t = (key, vars) => translate(code, key, vars)
  const fmt = formatters(code)
  const parts = [{ text: t('radar.statusDaily') }]
  const bj = status.updated ? beijing(status.updated) : null
  if (bj) parts.push({ text: t('radar.statusUpdated', { day: fmt.monthDay(bj.date), time: bj.time }), datetime: bj.datetime })
  if (status.latest) parts.push({ text: t('radar.statusLatest', { date: fmt.monthDay(status.latest) }), datetime: status.latest })
  const s = status.schedule
  if (s?.next) {
    // Weekend: our own short sentence. Holiday or one-off pause: the calendar's own short text.
    const reason = s.level === 'weekend' ? t('radar.statusWeekend') : (s[`short_${code}`] || s.short_en || t('radar.statusPaused'))
    parts.push({ text: t('radar.statusNext', { reason, weekday: fmt.weekday(s.next), day: fmt.monthDay(s.next) }) })
  }
  return parts
}

/** The line as one string ('a · b · c'), for llms.txt and tests. */
export const statusText = (status, code) => statusParts(status, code).map((part) => part.text).join(' · ')
