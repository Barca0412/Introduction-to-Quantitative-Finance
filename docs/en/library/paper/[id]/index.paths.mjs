// One static page per journal paper in Library → Academic papers → New journal papers (scripts/site/journal_pages.mjs).
import { journalPaths } from '../../../../../scripts/site/journal_pages.mjs'

export default { paths: () => journalPaths('en') }
