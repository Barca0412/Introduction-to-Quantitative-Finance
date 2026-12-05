// The /news/ pages: the last 7 days and the list of issues, per language (scripts/site/news_pages.mjs).
import { newsIndex } from '../../../scripts/site/news_pages.mjs'
import { LOCALES } from '../locales.mjs'

export default {
  watch: ['../../../data/news/site.json', '../../../data/news/hidden.yaml'],
  load() {
    return Object.fromEntries(LOCALES.map((l) => [l.code, newsIndex(l.code)]))
  },
}
