// The weekly digests without their papers, for /en/arxiv/weekly/ (scripts/site/paper_pages.mjs).
import { weekSummaries } from '../../../scripts/site/paper_pages.mjs'

export default {
  watch: ['../../public/arxiv-data/manifest.json'],
  load() {
    return weekSummaries()
  },
}
