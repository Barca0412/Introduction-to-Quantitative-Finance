// The /weekly/ page: every digest with its headline (scripts/site/weekly_digest.mjs).
import { weeklyIndex } from '../../../scripts/site/weekly_digest.mjs'

export default {
  watch: ['../../../data/news/site.json', '../../../data/news/hidden.yaml'],
  load() {
    return weeklyIndex()
  },
}
