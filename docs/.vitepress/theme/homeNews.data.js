// The home page's mobile cover (HomePage.vue): the latest news day, its top story and how many
// stories it has, per language. Only these few fields, so the home page does not carry the
// whole news index (news.data.js).
import { newsIndex } from '../../../scripts/site/news_pages.mjs'
import { LOCALES } from '../locales.mjs'

export function homeNews(code) {
  const day = newsIndex(code).days?.[0]
  const top = day?.events?.[0]
  if (!day || !top) return null
  return { day: day.day, label: day.label, count: day.events.length, top: { id: top.id, text: top.text, kind: top.kindName || '' } }
}

export default {
  watch: ['../../../data/news/site.json', '../../../data/news/hidden.yaml'],
  load() {
    return Object.fromEntries(LOCALES.map((l) => [l.code, homeNews(l.code)]))
  },
}
