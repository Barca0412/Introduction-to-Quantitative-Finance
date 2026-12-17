import { publicDatasets } from '../../../scripts/site/agent_data.mjs'
import { sortRecords } from '../../../scripts/site/public_data.mjs'
import { searchRecords } from './components/agent/research.mjs'

// A real first query, small enough to render without downloading the indexes.
export default {
  load() {
    const q = 'ETF'
    const data = publicDatasets(process.env.SITE_BUILT_AT || new Date().toISOString(), process.env.SITE_URL)
    const groups = {}
    for (const [name, { records }] of Object.entries(data)) {
      groups[name] = { count: records.length, ...searchRecords(name, sortRecords(name, records), { q, offset: 0, limit: 3 }) }
    }
    return { q, groups }
  },
}
