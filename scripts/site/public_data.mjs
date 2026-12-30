// Public, versioned data contract. Both site builds and the MCP adapter use this
// allowlist. Never read the private history, PDF files or unpublished abstracts.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { paperSitePath } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'
import { codeQuery, isHosted, readerQuery } from './library_files.mjs'
import { newsItemPath, newsWeekPath } from '../../docs/.vitepress/theme/components/news/newsText.mjs'
import { recordDate } from '../../docs/.vitepress/theme/components/agent/research.mjs'

export const SITE = 'https://quant.hfthnu.com'
export const VERSION = 1
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
export const sources = ['arxiv', 'nber', 'conference', 'journal', 'other']
export const statuses = ['published', 'accepted', 'working-paper', 'preprint', 'unknown']

// Stabilize ordering and part boundaries across deployments and offline copies.
export function sortRecords(name, records) {
  return records.sort((a, b) => recordDate(name, b).localeCompare(recordDate(name, a))
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

// Multiple sources may describe one paper. Only explicit venue metadata can
// establish acceptance or publication. Keep the upstream evidence for auditing.
function paper({ record: p, detail }, origin) {
  const v = p.v || {}
  const tags = []
  if (p.ar === 1) tags.push('arxiv')
  if (p.id.startsWith('nber:')) tags.push('nber')
  if (['conference', 'workshop'].includes(v.k)) tags.push('conference')
  if (v.k === 'journal') tags.push('journal')
  const status = statuses.includes(v.s) ? v.s
    : v.k === 'working-paper' || tags.includes('nber') ? 'working-paper'
    : p.ar === 1 ? 'preprint' : 'unknown'
  return {
    id: p.id, title: p.t, date: p.d, authors: p.a, author_count: p.an || p.a.length,
    sources: tags.length ? tags : ['other'], status,
    venue: p.v ? { name: v.n, kind: v.k, year: v.y, official: v.o === 1, decision: v.t, evidence: v.e } : null,
    url: p.u, radar_url: origin + paperSitePath(p.id), core: p.r === 3,
    domains: p.fd || [], methods: p.m || [], keywords: p.k || [],
    // IDs from the taxonomy reference file. Markets are omitted when the paper states none.
    paper_type: p.pt || null, tasks: p.tt || [], markets: p.dm || [],
    // The site's standard keywords with both names: [id, zh or en, kind, en when the 2nd is zh].
    terms: (p.kn || []).map(([id, a, , b]) => ({ id, zh: b ? a : null, en: b || a })),
    affiliations: p.f || [],
    // Links the authors wrote in the abstract or comment. Nobody has run the code.
    code_urls: p.cu || [], code_stated: p.cd === 1,
    summary: { zh: p.tl, en: p.te },
    points: { zh: detail?.pz, en: detail?.pe },
  }
}

export function paperDataset(manifest, papers, origin = SITE) {
  return {
    generated_at: manifest.generated_at,
    source: origin + '/arxiv-data/manifest.json',
    records: papers.map(row => paper(row, origin)),
  }
}

export function meetingDataset(data, origin = SITE) {
  // One program entry per presentation, even if a URL covers a whole session.
  const names = new Map(data.sources.map(s => [s.id, s.name_en || s.name]))
  return {
    generated_at: data.generated,
    source: origin + '/library-data/conferences.json',
    records: data.items.map(p => ({
      id: 'meeting:' + sha256(JSON.stringify([p.s, p.d, p.t, p.a, p.se])).slice(0, 24),
      conference: p.s, name: names.get(p.s), meeting_date: p.d, session: p.se,
      title: p.t, title_zh: p.tz, authors_display: p.a, url: p.u,
      summary: { zh: p.z, en: p.e },
    })),
  }
}

// Same public metadata as /library/. Do not infer missing dates from file times
// or read the PDFs. Use the main site's reader on both deployments.
export function reportDataset(catalog, builtAt, origin = SITE) {
  return {
    generated_at: builtAt, source: origin + '/library/',
    records: catalog.items.map(r => ({
      id: 'report:' + sha256(r.p).slice(0, 24),
      title: r.t, date: r.d || null, broker: r.b || null,
      collection: catalog.groups[r.g].name, series: r.sr || null, issue: r.s || null,
      url: isHosted(r.p) ? origin + '/library/read' + readerQuery(r.p) : r.u,
      code_urls: r.c.map(dir => origin + '/library/code' + codeQuery(dir)),
    })),
  }
}

// Only consume loadNews() output: it has applied the site's removal list.
// An event key can recur in another week. Keep the remaining citations together.
export function newsDataset(news, origin = SITE) {
  return {
    generated_at: news.generated_at, source: origin + '/news/',
    records: news.events.filter(e => e.zh || e.en).map(e => ({
      id: 'news:' + e.week + ':' + e.key, date: e.day, kind: e.kind,
      title: e.links[0].title || e.zh || e.en, summary: { zh: e.zh, en: e.en },
      url: e.links[0].url, week_url: origin + newsWeekPath('zh', e.week),
      // The story's own page; `origin`: whether links[0] is the organisation's own release or only the earliest report.
      page_url: origin + newsItemPath('zh', e.id), origin: e.origin === 'official' ? 'official' : 'earliest',
      links: e.links.map(({ name, name_en, url, title, official, paywall }) => ({
        name, name_en, url, title, official: Boolean(official), paywall: Boolean(paywall),
      })),
    })),
  }
}

// Content-addressed JSON arrays, comfortably below the site's 10 MiB file limit.
// Write catalog.json last so a partially written export cannot be advertised.
// `extras` are reference files that travel with the records (see EXTRAS): one
// content-addressed JSON each, verified by readers like a dataset part.
export const EXTRAS = ['taxonomy', 'topics', 'vectors', 'experiments']

// `studies` are what the site read from radar papers' full text ({ paper id: breakdown }, see
// publicStudies): too large for one file and read one paper at a time, so they go in parts of at
// most STUDY_PART_BYTES with an index of paper id -> part in the catalog.
export const STUDY_PART_BYTES = 4 * 1024 * 1024

export function writeSnapshot(dir, datasets, extras = {}, studies = null) {
  mkdirSync(dir, { recursive: true })
  const catalog = { version: VERSION, datasets: {} }
  const ids = studies ? Object.keys(studies).sort() : []
  if (ids.length) {
    const parts = [], index = {}
    let chunk = {}, size = 2
    const flush = () => {
      const data = JSON.stringify(chunk)
      const hash = sha256(data)
      const file = 'studies-' + hash + '.json'
      writeFileSync(join(dir, file), data)
      parts.push({ file, sha256: hash, count: Object.keys(chunk).length, bytes: Buffer.byteLength(data) })
      chunk = {}
      size = 2
    }
    for (const id of ids) {
      const bytes = Buffer.byteLength(JSON.stringify(id) + ':' + JSON.stringify(studies[id])) + 1
      if (size + bytes > STUDY_PART_BYTES && size > 2) flush()
      chunk[id] = studies[id]
      size += bytes
      index[id] = parts.length
    }
    flush()
    catalog.studies = { count: ids.length, parts, index }
  }
  for (const name of EXTRAS) {
    if (extras[name] == null) continue
    catalog.extras ||= {}
    const data = JSON.stringify(extras[name])
    const hash = sha256(data)
    const file = name + '-' + hash + '.json'
    writeFileSync(join(dir, file), data)
    catalog.extras[name] = { file, sha256: hash, bytes: Buffer.byteLength(data) }
  }
  for (const [name, { generated_at, source, records }] of Object.entries(datasets)) {
    const parts = []
    let rows = [], bytes = 2
    function flush() {
      if (!rows.length) return
      const data = '[' + rows.join(',') + ']'
      const hash = sha256(data)
      const file = name + '-' + hash + '.json'
      writeFileSync(join(dir, file), data)
      parts.push({ file, sha256: hash, count: rows.length, bytes: Buffer.byteLength(data) })
      rows = []
      bytes = 2
    }
    for (const record of sortRecords(name, records)) {
      const row = JSON.stringify(record)
      const size = Buffer.byteLength(row) + 1
      if (bytes + size > 4 * 1024 * 1024) flush()
      rows.push(row)
      bytes += size
    }
    flush()
    catalog.datasets[name] = { generated_at, source, count: records.length, parts }
  }
  writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n')
  return catalog
}
