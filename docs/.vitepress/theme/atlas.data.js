// The atlas page's data, read at build time: the checked milestones with their public
// numbers (scripts/site/atlas.mjs), and the research map, computed by hand with
// scripts/site/atlas_map.mjs into data/atlas/map.json. The map's papers also feed the
// business map (figure 2), which counts them by business stage and segment.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ATLAS_DIR, loadAtlas } from '../../../scripts/site/atlas.mjs'
import { ROOT } from '../../../scripts/site/lib.mjs'
import { englishTitles } from '../../../scripts/site/paper_library.mjs'
import { paperSlug } from './components/radar/paperLinks.mjs'

// The radar papers that have a page in this build. The map may be newer than the radar data
// a build starts from; a paper without a page here links to arXiv instead.
function radarPages() {
  const base = join(ROOT, 'docs', 'public', 'arxiv-data')
  const file = join(base, 'manifest.json')
  if (!existsSync(file)) return null
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  const slugs = new Set()
  for (const group of [manifest.recent, ...(manifest.archive || [])]) {
    for (const part of group?.papers || []) {
      const path = join(base, part.file)
      if (existsSync(path)) for (const paper of JSON.parse(readFileSync(path, 'utf8')).papers) slugs.add(paperSlug(paper.id))
    }
  }
  return slugs
}

function loadMap(ids) {
  const file = join(ATLAS_DIR, 'map.json')
  if (!existsSync(file)) return null
  const map = JSON.parse(readFileSync(file, 'utf8'))
  // Milestones removed since the map was computed are left out; their lines go with them.
  const pages = radarPages()
  // te: the English of a Chinese title, for the English page (AtlasPage.vue).
  const english = englishTitles()
  const papers = map.papers.map((p) => {
    if (english.has(p.k)) return { ...p, te: english.get(p.k) }
    const slug = p.h?.match(/^\/arxiv\/paper\/([^/]+)\/$/)?.[1]
    if (!slug || !pages || pages.has(slug)) return p
    return { ...p, h: /^\d{4}\.\d{4,5}(v\d+)?$/.test(slug) ? `https://arxiv.org/abs/${slug}` : '' }
  })
  const points = [...papers, ...map.milestones]
  const keep = points.map((p) => !p.m || ids.has(p.m))
  return {
    w: map.w, h: map.h, built: map.built, updated: map.updated || '', added: map.added || 0, sources: map.sources, papers: papers.length, points,
    edges: map.edges.filter(([a, b]) => keep[a] && keep[b]),
    regions: map.regions.filter((r) => r.zh && r.en),
  }
}

// The representative papers of the lineage figure (scripts/site/atlas_flow.mjs), drawn as squares.
function loadFlow() {
  const file = join(ATLAS_DIR, 'flow_papers.json')
  if (!existsSync(file)) return []
  const pages = radarPages()
  return JSON.parse(readFileSync(file, 'utf8')).papers.map((p) => {
    const slug = p.h?.match(/^\/arxiv\/paper\/([^/]+)\/$/)?.[1]
    const h = !slug || !pages || pages.has(slug) ? p.h : /^\d{4}\.\d{4,5}(v\d+)?$/.test(slug) ? `https://arxiv.org/abs/${slug}` : ''
    return { k: p.k, t: p.t, yr: p.yr, v: p.v, lane: p.lane, h, c: p.c }
  })
}

export default {
  watch: [`${ATLAS_DIR}/milestones.yaml`, `${ATLAS_DIR}/metrics.json`, `${ATLAS_DIR}/map.json`, `${ATLAS_DIR}/flow_papers.json`],
  load() {
    const atlas = loadAtlas()
    // The main figure as a picture, when this version's export is in docs/public/atlas/.
    const image = atlas ? `/atlas/ai-finance-atlas-${atlas.version}.png` : ''
    return {
      atlas,
      map: atlas ? loadMap(new Set(atlas.entries.map((entry) => entry.id))) : null,
      flow: atlas ? loadFlow() : [],
      image: image && existsSync(join(ROOT, 'docs', 'public', image)) ? image : '',
    }
  },
}
