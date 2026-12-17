// The months with papers, without the papers, for /arxiv/archive/ (scripts/site/paper_pages.mjs).
import { archiveSummaries } from '../../../scripts/site/paper_pages.mjs'

export default {
  watch: ['../../public/arxiv-data/manifest.json'],
  load() {
    return archiveSummaries()
  },
}
