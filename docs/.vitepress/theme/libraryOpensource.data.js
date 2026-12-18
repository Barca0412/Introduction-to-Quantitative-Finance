import { opensourceCatalog } from './library.data.js'

export default {
  watch: ['../../../data/library/opensource.yaml'],
  load: () => opensourceCatalog(),
}
