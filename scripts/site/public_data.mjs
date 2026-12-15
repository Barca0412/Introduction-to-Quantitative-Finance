// Public, versioned data contract. Both site builds and the MCP adapter use this
// allowlist. Never read the private history, PDF files or unpublished abstracts.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { paperSitePath } from '../../docs/.vitepress/theme/components/radar/paperLinks.mjs'

export const SITE = 'https://quant.hfthnu.com'
export const VERSION = 1
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
export const sources = ['arxiv', 'nber', 'conference', 'journal', 'other']
export const statuses = ['published', 'accepted', 'working-paper', 'preprint', 'unknown']

// Stabilize ordering and part boundaries across deployments and offline copies.
export function sortRecords(name, records) {
  const date = name === 'papers' ? 'date' : 'meeting_date'
  return records.sort((a, b) => a[date] !== b[date] ? (a[date] > b[date] ? -1 : 1)
    : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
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

// Content-addressed JSON arrays, comfortably below the site's 10 MiB file limit.
// Write catalog.json last so a partially written export cannot be advertised.
export function writeSnapshot(dir, datasets) {
  mkdirSync(dir, { recursive: true })
  const catalog = { version: VERSION, datasets: {} }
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
