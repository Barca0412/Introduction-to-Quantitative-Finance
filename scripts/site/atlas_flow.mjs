#!/usr/bin/env node
// The representative papers of the atlas's lineage figure (/atlas/, "研究脉络"): the AI × finance
// papers since 2020 that meet one of the rules below, drawn as small squares beside the milestones.
// The rules are the page's own criteria (atlas.criteria* in i18n/messages/atlas.mjs); keep both
// in step. Reads the cache that scripts/atlas/corpus.py writes and the labels in
// data/atlas/.cache/labels.json and lanes.json, with the editors' corrections in
// data/atlas/flow_overrides.json; writes data/atlas/flow_papers.json.
//
//   node scripts/site/atlas_flow.mjs            writes the list; papers with no route yet are
//                                               listed in data/atlas/.cache/flow_todo.json
//   node scripts/site/atlas_flow.mjs --review   also prints how each milestone fares
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ATLAS_DIR, LANES, loadAtlas } from './atlas.mjs'
import { ROOT, readYaml } from './lib.mjs'
import { paperSlug } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'

const CACHE = join(ATLAS_DIR, '.cache')
export const FLOW_FILE = join(ATLAS_DIR, 'flow_papers.json')
const PAGES_FILE = join(ROOT, 'data', 'papers', 'papers.json')

/** The thresholds, as the page states them. */
export const RULES = {
  since: 2020, // representative papers: published in or after this year
  perYear: 10, // average citations a year, for papers out at least a full year
  inCorpus: 3, // cited by at least this many papers of the research map
  recentYears: 2, // "recent": published this year or the year before
  // milestones
  milestonePerYear: 30,
  milestoneStars: 500,
  milestoneInCorpus: 5,
}
export const NOVEL = ['task', 'dataset', 'benchmark']

const readJson = (file, fallback = null) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback)
export const titleKey = (title) => String(title || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Average citations a year: citations over the years since publication, counting both ends. */
export const citesPerYear = (cites, year, now) => (cites || 0) / Math.max(1, now - year + 1)

/**
 * Which rules a paper meets: 'cites' (a full year old and ≥ perYear citations a year),
 * 'used' (cited by ≥ inCorpus papers of the map) and 'new' (recent, formally accepted, and
 * proposing a new task, dataset or benchmark).
 */
export function reasons(paper, now, rules = RULES) {
  const why = []
  if (paper.year <= now - 1 && citesPerYear(paper.cites, paper.year, now) >= rules.perYear) why.push('cites')
  if ((paper.inCorpus || 0) >= rules.inCorpus) why.push('used')
  if (paper.year > now - rules.recentYears && paper.accepted && NOVEL.includes(paper.novel)) why.push('new')
  return why
}

/**
 * How a milestone fares against the milestone rules: influence and use from the public numbers,
 * and the editors' judgement recorded in its `basis` (first, adopted, survey, industry, niche).
 */
export function milestoneReasons(entry, now, rules = RULES) {
  const year = Number(entry.date.slice(0, 4))
  const why = [...(entry.basis || [])]
  if (citesPerYear(entry.cites, year, now) >= rules.milestonePerYear) why.push('cites')
  if ((entry.stars || 0) >= rules.milestoneStars) why.push('stars')
  if ((entry.inCorpus || 0) >= rules.milestoneInCorpus) why.push('used')
  return why
}

export function buildFlow({ now = new Date().getFullYear(), review = false } = {}) {
  const rows = readFileSync(join(CACHE, 'corpus.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  const labels = readJson(join(CACHE, 'labels.json'), {})
  const lanes = readJson(join(CACHE, 'lanes.json'), {})
  // The editors' corrections to the model's judgements, kept in the repository.
  for (const [key, fix] of Object.entries(readJson(join(ATLAS_DIR, 'flow_overrides.json'), { papers: {} }).papers)) {
    lanes[key] = { ...lanes[key], ...(fix.lane && { lane: fix.lane }), ...(fix.novel && { novel: fix.novel }) }
  }
  const works = readJson(join(CACHE, 'openalex.json'), {})
  const pages = new Map((readJson(PAGES_FILE, { papers: [] }).papers).map((p) => [p.k, p.s]))
  const atlas = loadAtlas()
  const workOf = (row) => (row.work ? works[`openalex:${row.work}`] : null)

  // The research map's papers: AI × finance (labels), 2020 on.
  // Editorial notices (corrections, retractions, expressions of concern) are not papers.
  const NOTICE = /^(expression of concern|correction|corrigendum|erratum|retraction|retracted)\b/i
  const pool = rows.filter((row) => labels[row.key]?.fin === 1 && row.year >= RULES.since && row.track !== 'workshop' && !NOTICE.test(row.t))
  const citedBy = new Map() // OpenAlex id -> how many map papers cite it
  for (const row of pool) for (const ref of workOf(row)?.refs || []) citedBy.set(ref, (citedBy.get(ref) || 0) + 1)

  // A milestone is drawn by name; it is not drawn again as a square.
  // Matched by arXiv id, DOI or title (the milestone's own, or the one its citations were counted
  // under); and by a coined name such as "DeepFund" or "FinEval" leading the title or presented
  // in it, since a venue version may carry a different title from the preprint.
  const metrics = readJson(join(ATLAS_DIR, 'metrics.json'), { items: {} }).items
  const taken = new Set()
  const coined = []
  for (const e of atlas.entries) {
    const raw = e.paper || ''
    const ax = raw.match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/)?.[1]
    const doi = raw.match(/doi\.org\/(.+)$/)?.[1]?.toLowerCase()
    const titles = [e.title, metrics[e.id]?.cited_title].filter(Boolean)
    for (const id of [ax && `ax:${ax}`, doi && `doi:${doi}`, ...titles.map((t) => `t:${titleKey(t)}`)]) if (id) taken.add(id)
    // "DeepFund: …", or "… Going Live with DeepFund for …"; not "FinRL-podracer" or "Customized FinGPT Search Agents".
    if (/^[A-Za-z][A-Za-z0-9-]{4,}$/.test(e.name) && /[a-z][A-Z]|^[A-Z]{2,}[a-z]/.test(e.name)) coined.push(new RegExp(`^${e.name}\\s*:|\\bwith ${e.name} for\\b`, 'i'))
  }
  const isMilestone = (row) => [row.arxiv && `ax:${row.arxiv}`, row.doi && `doi:${String(row.doi).toLowerCase()}`, `t:${titleKey(row.t)}`].some((id) => id && taken.has(id))
    || coined.some((name) => name.test(row.t))

  const papers = []
  const todo = []
  for (const row of pool) {
    if (isMilestone(row)) continue
    const w = workOf(row)
    const paper = {
      year: row.year, cites: w?.cites ?? 0, inCorpus: w?.oa ? citedBy.get(w.oa) || 0 : 0,
      accepted: row.src === 'venue' || (row.src === 'radar' && row.accepted === true),
      novel: lanes[row.key]?.novel,
    }
    // Recent accepted papers need the "new task, dataset or benchmark" judgement before the rules apply.
    const recent = paper.year > now - RULES.recentYears && paper.accepted
    const why = reasons(paper, now)
    if (!why.length && !(recent && !lanes[row.key])) continue
    const lane = lanes[row.key]?.lane
    if (!lane) { todo.push({ key: row.key, need: recent ? ['lane', 'novel'] : ['lane'] }); continue }
    if (!why.length) continue
    const h = row.src === 'radar' ? `/arxiv/paper/${paperSlug(row.radar)}/` : pages.has(row.key) ? `/paper/${pages.get(row.key)}/` : ''
    papers.push({ k: row.key, t: row.t, yr: row.year, v: row.src === 'radar' ? row.venue || 'arXiv' : row.venue, lane, h, why, c: paper.cites, u: paper.inCorpus })
  }
  papers.sort((a, b) => a.yr - b.yr || b.c - a.c || a.t.localeCompare(b.t))

  const out = { built: new Date().toISOString().slice(0, 10), rules: RULES, papers }
  writeFileSync(FLOW_FILE, `${JSON.stringify(out)}\n`)
  writeFileSync(join(CACHE, 'flow_todo.json'), `${JSON.stringify(todo)}\n`)

  if (review) {
    // A milestone's paper in the corpus (by DOI, arXiv id or title) gives the year of formal
    // publication, which OpenAlex counts citations from, and the papers of the map that cite it;
    // otherwise its OpenAlex work by DOI, and the year of its date.
    const byDoi = {}
    for (const w of Object.values(works)) if (w.doi) byDoi[String(w.doi).toLowerCase()] = w
    const rowBy = new Map()
    for (const row of rows) for (const id of [row.doi && `doi:${String(row.doi).toLowerCase()}`, row.arxiv && `ax:${row.arxiv}`, `t:${titleKey(row.t)}`]) if (id && !rowBy.has(id)) rowBy.set(id, row)
    const raw = new Map(readYaml(join(ATLAS_DIR, 'milestones.yaml')).entries.map((e) => [e.id, e]))
    const lines = atlas.entries.map((e) => {
      const doi = (raw.get(e.id)?.doi || e.paper.match(/doi\.org\/(.+)$/)?.[1] || '').toLowerCase()
      const ax = raw.get(e.id)?.arxiv || e.paper.match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/)?.[1]
      const row = [doi && `doi:${doi}`, ax && `ax:${ax}`, e.title && `t:${titleKey(e.title)}`, metrics[e.id]?.cited_title && `t:${titleKey(metrics[e.id].cited_title)}`].map((id) => id && rowBy.get(id)).find(Boolean)
      const w = (row && workOf(row)) || byDoi[doi]
      const inCorpus = w?.oa ? citedBy.get(w.oa) || 0 : null
      const year = row?.year || Number(e.date.slice(0, 4))
      const why = milestoneReasons({ ...e, date: `${year}`, inCorpus }, now)
      return { id: e.id, lane: e.lane, date: e.date, year, cites: e.cites, perYear: Math.round(citesPerYear(e.cites, year, now)), stars: e.stars, inCorpus, why }
    })
    writeFileSync(join(CACHE, 'milestone_review.json'), `${JSON.stringify(lines, null, 1)}\n`)
    console.log(`Milestones meeting an influence or use rule: ${lines.filter((l) => l.why.length).length}/${lines.length} (data/atlas/.cache/milestone_review.json)`)
  }
  const byLane = Object.fromEntries(LANES.map((lane) => [lane, papers.filter((p) => p.lane === lane).length]))
  console.log(`Representative papers: ${papers.length} ${JSON.stringify(byLane)}; ${todo.length} need a route first (data/atlas/.cache/flow_todo.json).`)
  return out
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  buildFlow({ review: process.argv.includes('--review') })
}
