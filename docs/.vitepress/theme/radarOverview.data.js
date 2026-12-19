import { radarOverview } from '../../../scripts/site/paper_pages.mjs'

export default {
  watch: ['../../public/arxiv-data/manifest.json', '../../public/arxiv-data/agg/leaders.json'],
  load: () => radarOverview(),
}
