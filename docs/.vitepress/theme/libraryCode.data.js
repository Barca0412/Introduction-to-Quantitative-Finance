import { codeIndex } from './library.data.js'

export default {
  watch: ['../../../data/library/external.json', '../../../data/library/repro.yaml'],
  load: () => codeIndex(),
}
