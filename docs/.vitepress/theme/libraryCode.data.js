import { codeIndex } from './library.data.js'

export default {
  watch: ['../../../data/library/external.json', '../../../data/library/repro.yaml', '../../../资料/卖方金工研报/**/*.pdf'],
  load: () => codeIndex(),
}
