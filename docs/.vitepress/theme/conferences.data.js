// 研报库 → 金融学会议 → 看板: the dashboards counted by scripts/conferences/site_data.py
// (data/conferences/dashboard.json). Imported only by ConferenceView.vue, which the library page loads
// when it shows the conferences, so the other library pages do not carry this data.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from '../../../scripts/site/lib.mjs'

export function conferenceDashboards(file = join(ROOT, 'data', 'conferences', 'dashboard.json')) {
 if (!existsSync(file)) return null
 const data = JSON.parse(readFileSync(file, 'utf8'))
 return data.confs?.length ? data : null
}

export default {
 watch: ['../../../data/conferences/dashboard.json'],
 load() {
  return conferenceDashboards()
 },
}
