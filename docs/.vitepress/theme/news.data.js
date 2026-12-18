// The /news/ pages: the last 7 days and the list of issues, per language (scripts/site/news_pages.mjs).
import { newsIndex } from '../../../scripts/site/news_pages.mjs'
import { LOCALES } from '../locales.mjs'

export default {
  watch: ['../../../data/news/site.json', '../../../data/news/hidden.yaml'],
  load() {
    return Object.fromEntries(LOCALES.map(({ code }) => {
      const index = newsIndex(code)
      // The list already includes the daily stories. Only individual issues
      // render current.sections, which they get from their own route params.
      if (index.current) delete index.current.sections
      return [code, index]
    }))
  },
}
