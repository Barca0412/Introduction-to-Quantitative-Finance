// The atlas page's data, read at build time: the checked milestones with their public
// numbers (scripts/site/atlas.mjs), and the research map, computed by hand with
// scripts/site/atlas_map.mjs into data/atlas/map.json. The map's papers also feed the
// business map (figure 2), which counts them by business stage and segment.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ATLAS_DIR, loadAtlas } from '../../../scripts/site/atlas.mjs'
import { ROOT } from '../../../scripts/site/lib.mjs'

function loadMap(ids) {
  const file = join(ATLAS_DIR, 'map.json')
  if (!existsSync(file)) return null
  const map = JSON.parse(readFileSync(file, 'utf8'))
  // Milestones removed since the map was computed are left out; their lines go with them.
  const points = [...map.papers, ...map.milestones]
  const keep = points.map((p) => !p.m || ids.has(p.m))
  return {
    w: map.w, h: map.h, built: map.built, sources: map.sources, papers: map.papers.length, points,
    edges: map.edges.filter(([a, b]) => keep[a] && keep[b]),
    regions: map.regions.filter((r) => r.zh && r.en),
  }
}

export default {
  watch: [`${ATLAS_DIR}/milestones.yaml`, `${ATLAS_DIR}/metrics.json`, `${ATLAS_DIR}/map.json`],
  load() {
    const atlas = loadAtlas()
    // The main figure as a picture, when this version's export is in docs/public/atlas/.
    const image = atlas ? `/atlas/ai-finance-atlas-${atlas.version}.png` : ''
    return {
      atlas,
      map: atlas ? loadMap(new Set(atlas.entries.map((entry) => entry.id))) : null,
      image: image && existsSync(join(ROOT, 'docs', 'public', image)) ? image : '',
    }
  },
}
