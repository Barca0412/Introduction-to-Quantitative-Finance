import { browserCatalog, journalPapers, paperCatalog } from './library.data.js'

export default {
  watch: ['../../../论文/**/*.pdf', '../../../data/library/external.json', '../../../data/library/repro.yaml', '../../../data/journals/site.json'],
  load: () => ({ files: browserCatalog(paperCatalog()), journals: journalPapers() }),
}
