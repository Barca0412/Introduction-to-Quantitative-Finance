// Generate the Agent page's initial search and the v1 export from the same
// public records. The data loaders filter hidden news and unpublished papers.
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { reportCatalog } from '../../docs/.vitepress/theme/library.data.js'
import { NEWS_LIVE } from '../../docs/.vitepress/theme/components/news/newsText.mjs'
import { loadRadar } from './paper_pages.mjs'
import { loadNews } from './news_pages.mjs'
import { paperDataset, meetingDataset, reportDataset, newsDataset, SITE } from './public_data.mjs'

export function publicDatasets(builtAt, origin = SITE) {
  const radar = loadRadar()
  const news = NEWS_LIVE && loadNews()
  const file = fileURLToPath(new URL('../../docs/public/library-data/conferences.json', import.meta.url))
  const meetings = existsSync(file) && JSON.parse(readFileSync(file, 'utf8'))
  return {
    ...(radar && { papers: paperDataset(radar.manifest, radar.papers, origin) }),
    ...(meetings?.generated && { meetings: meetingDataset(meetings, origin) }),
    reports: reportDataset(reportCatalog(), builtAt, origin),
    ...(news && { news: newsDataset(news, origin) }),
  }
}
