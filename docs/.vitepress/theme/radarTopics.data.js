// Every direction and question page with its size, per language, for /arxiv/topic/
// (scripts/site/topic_pages.mjs).
import { topicSummaries } from '../../../scripts/site/topic_pages.mjs'
import { LOCALES } from '../locales.mjs'

export default {
  watch: ['../../public/arxiv-data/manifest.json', '../../../data/topics/questions.json'],
  load() {
    return Object.fromEntries(LOCALES.map((l) => [l.code, topicSummaries(l.code)]))
  },
}
