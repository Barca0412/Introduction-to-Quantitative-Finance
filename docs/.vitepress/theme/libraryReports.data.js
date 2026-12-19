import { browserCatalog, reportCatalog } from './library.data.js'

export default {
  watch: ['../../../资料/卖方金工研报/**/*.pdf', '../../../data/library/*.json', '../../../data/library/repro.yaml'],
  load: () => browserCatalog(reportCatalog()),
}
