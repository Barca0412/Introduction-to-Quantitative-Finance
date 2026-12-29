// Papers researchers wanted that the site lacks, for the administrator's dashboard.
//
//   node agent/gaps.mjs --log-dir DIR --coverage FILE [--days 30] > gaps.json
//
// Reads the hosted endpoint's usage log (agent/usage.mjs writes it) for the papers AIs looked up
// with check_papers and the ones they reported with report_gap, and looks each one up again in
// the current paper index: a paper the site has added since drops out on its own. What is left,
// merged by title and counted, is what to add first.
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createCoverage, answer, norm } from './coverage.mjs'
import { isEntry } from './entry.mjs'

async function rowsSince(dir, from) {
  let files = []
  try { files = await readdir(dir) } catch { return [] }
  const rows = []
  for (const file of files.filter(f => /^usage-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f.slice(6, 16) >= from).sort()) {
    for (const line of (await readFile(join(dir, file), 'utf8')).split('\n')) {
      if (!line) continue
      try { rows.push(JSON.parse(line)) } catch { /* a torn line is skipped */ }
    }
  }
  return rows
}

/** Each wanted paper once: how often it was asked for, when, in which question, and what the site says of it now. */
export function gapsOf(rows, index) {
  const wanted = new Map()
  const add = (row, title, extra = {}) => {
    const key = norm(title)
    if (key.length < 6) return
    const now = index ? answer(index, title) : null
    if (now && now.status !== 'not_in_index') return   // the site has it (now)
    const gap = wanted.get(key) || { title, times: 0, checked: 0, reported: 0, first: row.ts, last: row.ts, urls: [], questions: [] }
    gap.times += 1
    gap[extra.reported ? 'reported' : 'checked'] += 1
    gap.last = row.ts > gap.last ? row.ts : gap.last
    gap.first = row.ts < gap.first ? row.ts : gap.first
    for (const field of ['venue', 'year', 'why']) if (extra[field] && !gap[field]) gap[field] = extra[field]
    if (extra.url && !gap.urls.includes(extra.url) && gap.urls.length < 3) gap.urls.push(extra.url)
    const question = row.args?.question
    if (question && !gap.questions.includes(question) && gap.questions.length < 2) gap.questions.push(question)
    wanted.set(key, gap)
  }
  for (const row of rows) {
    if (row.private || !row.args) continue
    if (row.tool === 'check_papers') for (const title of row.args.papers || []) add(row, String(title))
    if (row.tool === 'report_gap') for (const p of row.args.papers || []) if (p?.title) add(row, String(p.title), { ...p, reported: true })
  }
  // A DOI or an arXiv id looked up alone says nothing to a person reading the list: keep titles.
  return [...wanted.values()].filter(g => !/^(?:10\.\d{4,9}\/|arxiv:|https?:\/\/|\d{4}\.\d{4,5})/i.test(g.title) || g.reported)
    .sort((a, b) => b.reported - a.reported || b.times - a.times || b.last.localeCompare(a.last))
}

export async function gapReport(dir, coverageFile, { days = 30, now = new Date() } = {}) {
  const from = new Date(now.getTime() - (days - 1) * 86400e3).toISOString().slice(0, 10)
  const rows = await rowsSince(dir, from)
  const index = await createCoverage(coverageFile)()
  const gaps = gapsOf(rows, index)
  return {
    generated_at: now.toISOString(), period: { days, from, to: now.toISOString().slice(0, 10) },
    index_loaded: Boolean(index), checks: rows.filter(r => r.tool === 'check_papers').length,
    reports: rows.filter(r => r.tool === 'report_gap').length, total: gaps.length, gaps: gaps.slice(0, 200),
  }
}

if (isEntry(import.meta.url)) {
  const { values } = parseArgs({ options: { 'log-dir': { type: 'string' }, coverage: { type: 'string' }, days: { type: 'string' } } })
  if (!values['log-dir']) throw new Error('Usage: node agent/gaps.mjs --log-dir DIR --coverage FILE [--days 30]')
  const report = await gapReport(resolve(values['log-dir']), values.coverage && resolve(values.coverage), { days: Number(values.days || 30) })
  console.log(JSON.stringify(report, null, 1))
}
