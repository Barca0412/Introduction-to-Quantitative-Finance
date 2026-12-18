// When each generated page last changed, for the sitemap's <lastmod>.
//
// The paper pages and weekly digests have no git history: they are rebuilt from the data on
// every deployment. Their <lastmod> used to be the paper's own date (for a paper known only by
// its year, 1 January), which says nothing about when our page changed. Search engines only
// use <lastmod> when it is consistently accurate, so it now records the page itself:
//
//   - every build fingerprints what each generated page shows (pageContents in paper_pages.mjs);
//   - the deployed site publishes the fingerprints and dates as /page-dates.json;
//   - the next build reads that file back (PAGE_DATES_PREVIOUS, downloaded by the workflow):
//     a page whose fingerprint is unchanged keeps its date; a new or changed page gets this
//     build's time (SITE_BUILT_AT, one time shared by both site builds).
//
// Without a previous file (the first deployment with this, or a local build) every page gets
// this build's time. Pages written in Markdown keep VitePress' git-based date.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

export const PAGE_DATES_FILE = 'page-dates.json'
// Part of every fingerprint. Raise it when a change to the templates changes every generated
// page in a way readers or search engines would notice (text, links, structured data), so all
// their dates move once; leave it for changes to styling or scripts.
export const PAGE_TEMPLATE_VERSION = 2

const hash = (json) => createHash('sha256').update(`${PAGE_TEMPLATE_VERSION}\n${json}`).digest('hex').slice(0, 20)

/** `value` without the object fields that hold nothing ('', null, false, [], {}); list items stay. */
function filled(value) {
  if (Array.isArray(value)) return value.map(filled)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, filled(v)])
    .filter(([, v]) => v !== '' && v !== null && v !== false && !(typeof v === 'object' && !Object.keys(v).length)))
}

/**
 * Short, stable fingerprint of a page's content. Empty fields are left out: a new field then
 * changes only the pages that have something in it (adding `code` on 2026-12-17 gave some
 * 1,200 paper pages without any code a new date).
 */
export const fingerprint = (value) => hash(JSON.stringify(filled(JSON.parse(JSON.stringify(value)))))
// Fingerprints published before 2026-12-18 counted empty fields. Accepting them keeps the dates
// over the change; can go once a deployment with the new fingerprints is live.
const oldFingerprint = (value) => hash(JSON.stringify(value))

/** The previous deployment's dates ({ path: { h, d } }), or null when missing or unreadable. */
export function readPageDates(file) {
  if (!file || !existsSync(file)) return null
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (!data || typeof data.pages !== 'object') return null
    return Object.fromEntries(Object.entries(data.pages).filter(([, v]) => v && typeof v.h === 'string' && !Number.isNaN(Date.parse(v.d))))
  } catch {
    return null
  }
}

/**
 * Map path -> { h, d }: `contents` (Map path -> what the page shows) fingerprinted, with the
 * previous date kept where the fingerprint matches and `now` (ISO time) everywhere else.
 */
export function pageDates(contents, previous, now) {
  const out = new Map()
  for (const [path, content] of contents) {
    const h = fingerprint(content)
    const before = previous?.[path]
    const same = before && (before.h === h || before.h === oldFingerprint(content))
    out.set(path, { h, d: same ? before.d : now })
  }
  return out
}

/** The file the deployed site publishes, read back by the next build. */
export const pageDatesJson = (dates, builtAt) =>
  `${JSON.stringify({ built_at: builtAt, pages: Object.fromEntries([...dates].sort(([a], [b]) => a.localeCompare(b))) })}\n`
