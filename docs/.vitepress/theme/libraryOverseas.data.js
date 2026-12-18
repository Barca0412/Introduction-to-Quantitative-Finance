import { overseasCatalog } from './library.data.js'

export default {
  watch: ['../../../data/library/overseas.yaml', '../../../data/overseas/site.json'],
  load: () => overseasCatalog(),
}
