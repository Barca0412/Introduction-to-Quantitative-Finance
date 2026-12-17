import { nberPapers } from '../../../scripts/site/paper_pages.mjs'

export default {
  watch: ['../../public/arxiv-data/manifest.json'],
  load() {
    return nberPapers()
  },
}
