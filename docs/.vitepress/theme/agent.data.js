import { publicDatasets, reach } from '../../../scripts/site/agent_data.mjs'
import { sortRecords } from '../../../scripts/site/public_data.mjs'
import { loadRadar } from '../../../scripts/site/paper_pages.mjs'
import { loadNews } from '../../../scripts/site/news_pages.mjs'
import { acceptedAtConferences } from './homeDash.data.js'
import { searchRecords } from './components/agent/research.mjs'

// A real first query, small enough to render without downloading the indexes, and the
// numbers the page leads with.
export default {
  load() {
    const q = 'ETF'
    const data = publicDatasets(process.env.SITE_BUILT_AT || new Date().toISOString(), process.env.SITE_URL)
    const groups = {}
    for (const [name, { records }] of Object.entries(data)) {
      groups[name] = { count: records.length, ...searchRecords(name, sortRecords(name, records), { q, offset: 0, limit: 3 }) }
    }
    const radar = loadRadar()
    const stats = reach(data, { scanned: radar?.manifest.history_papers || 0, weeks: loadNews()?.weeks || [], accepted: acceptedAtConferences(radar) })
    return { q, groups, stats }
  },
}
