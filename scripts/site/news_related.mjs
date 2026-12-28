// Related stories and papers for the story pages (/news/item/<id>/), worked out before the
// build (npm run docs:gen) and written to data/news/related.json, which news_pages.mjs reads.
//
// Each story's English summary (the Chinese one where there is no English) is embedded with
// the model the paper radar uses (all-MiniLM-L6-v2, from docs/public/models via atlas_map's
// embedder; about two seconds for every story, so nothing is cached), so a story and a paper are compared in the same space:
//   related stories  the closest stories within 30 days either side that share the kind or a
//                    finance area, similarity at least NEWS_MIN
//   related papers   the closest core papers on the radar (relevance 3) that share a finance
//                    area with the story, similarity at least PAPER_MIN, compared with the
//                    radar's own int8 vectors (similarity alone pairs a market story with any
//                    paper on markets, 2026-12-27 check); none for funding and market stories
//                    (kind "capital"), which seldom have a paper about them
// Without news data, radar data or the model, it writes nothing and the pages show no such boxes.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { RELATED_FILE, loadNews } from './news_pages.mjs'
import { loadRadar } from './paper_pages.mjs'

const NEWS_MAX = 4
const PAPER_MAX = 3
const NEWS_MIN = 0.45
const PAPER_MIN = 0.45
const WINDOW_DAYS = 30
const DAY_MS = 86_400_000

const dot = (a, b) => { let s = 0; for (let k = 0; k < a.length; k += 1) s += a[k] * b[k]; return s }
const unit = (v) => { const n = Math.hypot(...v) || 1; return Float32Array.from(v, (x) => x / n) }

/** { news: { id: [ids] }, papers: { id: [paper ids] } } from story vectors and the radar's papers. */
export function relate(events, vectors, papers = []) {
  const news = {}
  const out = {}
  const time = (e) => Date.parse(`${e.day}T00:00:00Z`)
  events.forEach((e, i) => {
    const own = vectors[i]
    news[e.id] = events.map((o, j) => [o, j]).filter(([o, j]) => j !== i && o.id !== e.id
      && Math.abs(time(o) - time(e)) <= WINDOW_DAYS * DAY_MS
      && (o.kind === e.kind || (o.domains || []).some((d) => d !== 'general' && (e.domains || []).includes(d))))
      .map(([o, j]) => [o.id, dot(own, vectors[j])]).filter(([, s]) => s >= NEWS_MIN)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, NEWS_MAX).map(([id]) => id)
    const areas = new Set(e.kind === 'capital' ? [] : (e.domains || []).filter((d) => d !== 'general'))
    out[e.id] = papers.filter((p) => (p.domains || []).some((d) => areas.has(d))).map((p) => [p.id, dot(own, p.vector)]).filter(([, s]) => s >= PAPER_MIN)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, PAPER_MAX).map(([id]) => id)
  })
  return { news, papers: out }
}

async function main() {
  const data = loadNews()
  if (!data?.events?.length) { console.log('news related: no news data, nothing written'); return }
  let embedder
  try { embedder = await (await import('./atlas_map.mjs')).embedder() } catch (error) {
    console.warn(`news related: ${error.message}; story pages get no related stories or papers`)
    return
  }
  // atlas_map's save() writes the atlas research cache; not called here.
  const { embed } = embedder
  const events = data.events
  const vectors = []
  for (const e of events) vectors.push(await embed(e.en || e.zh))
  const radar = loadRadar()
  const papers = (radar?.papers || []).filter(({ record }) => record.r === 3 && radar.vectors.has(record.id))
    .map(({ record }) => ({ id: record.id, domains: record.fd || [], vector: unit(radar.vectors.get(record.id)) }))
  const related = { built: new Date().toISOString(), ...relate(events, vectors, papers) }
  mkdirSync(dirname(RELATED_FILE), { recursive: true })
  writeFileSync(RELATED_FILE, JSON.stringify(related))
  const withNews = Object.values(related.news).filter((l) => l.length).length
  const withPapers = Object.values(related.papers).filter((l) => l.length).length
  console.log(`news related: ${events.length} stories, ${withNews} with related stories, ${withPapers} with related papers (${papers.length} core papers)`)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main()
