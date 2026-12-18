// FinPaperRadar numbers and newest papers at build time (scripts/site/paper_pages.mjs).
// The home page and the radar pages show these in their HTML, so search engines and
// readers without JavaScript see real numbers and papers. The homepage checks the
// manifest version before fetching the feed. null when the site data has not been built.
import { radarSnapshot } from '../../../scripts/site/paper_pages.mjs'

export default {
  watch: ['../../public/arxiv-data/manifest.json'],
  load() {
    return radarSnapshot()
  },
}
