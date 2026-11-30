// Text lookup and formatting for one language, without Vue (usable in node tests and
// plain .mjs helpers). Components use useI18n() from ./index.js instead.
//
// Message tables live in ./messages/<area>.mjs as { zh: {...}, en: {...} }; keys are
// written '<area>.<key>'. A value is a string with {name} placeholders, or a function
// of the placeholder object (for plurals and sentences that change shape).
import { FALLBACK_CODE, LOCALES, ROOT_LOCALE, localeByCode } from '../../locales.mjs'
import { MESSAGES } from './messages/index.mjs'

const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (all, name) => (vars && vars[name] != null ? String(vars[name]) : all))

/** The message for `key` in `code`, falling back to English, then to the root language. */
export function translate(code, key, vars) {
  const chain = [code, FALLBACK_CODE, ROOT_LOCALE.code]
  for (const c of chain) {
    const value = MESSAGES[c]?.[key]
    if (value === undefined) continue
    return typeof value === 'function' ? value(vars || {}) : fill(value, vars)
  }
  if (typeof console !== 'undefined') console.warn(`[i18n] missing message: ${key}`)
  return key
}

/** Keys the root language has and `code` does not (for the test that lists missing text). */
export function missingKeys(code) {
  const own = MESSAGES[code] || {}
  return Object.keys(MESSAGES[ROOT_LOCALE.code]).filter((key) => !(key in own))
}

const asDate = (d) => {
  if (d instanceof Date) return d
  const s = String(d || '')
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s)
}
const valid = (date) => !Number.isNaN(date.getTime())

/** Formatting for one language. Dates are read as calendar days (UTC). */
export function formatters(code) {
  const locale = localeByCode(code)
  const lang = locale.lang
  const zh = locale.code === 'zh'
  return {
    /** '11 月 26 日' / '26 Nov' */
    monthDay(d) {
      const date = asDate(d)
      if (!valid(date)) return ''
      if (zh) return `${date.getUTCMonth() + 1} 月 ${date.getUTCDate()} 日`
      return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date)
    },
    /** '2026 年 11 月 26 日' / '26 Nov 2026' */
    date(d) {
      const date = asDate(d)
      if (!valid(date)) return ''
      if (zh) return `${date.getUTCFullYear()} 年 ${date.getUTCMonth() + 1} 月 ${date.getUTCDate()} 日`
      return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date)
    },
    /** '周四' / 'Thu' */
    weekday(d) {
      const date = asDate(d)
      return valid(date) ? new Intl.DateTimeFormat(lang, { weekday: 'short', timeZone: 'UTC' }).format(date) : ''
    },
    /** '2026 年 11 月' / 'Nov 2026' for 'YYYY-MM' */
    month(ym) {
      const m = String(ym || '').match(/^(\d{4})-(\d{2})/)
      if (!m) return String(ym || '')
      if (zh) return `${m[1]} 年 ${Number(m[2])} 月`
      return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : lang, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m[1]}-${m[2]}-01T00:00:00Z`))
    },
    number(n) {
      return n == null || n === '' || Number.isNaN(Number(n)) ? String(n ?? '') : new Intl.NumberFormat(lang).format(Number(n))
    },
    /** A list of names: '甲、乙' / 'A, B' */
    list(items) {
      const xs = (items || []).filter(Boolean)
      return zh ? xs.join('、') : xs.join(', ')
    },
  }
}

export { LOCALES }
