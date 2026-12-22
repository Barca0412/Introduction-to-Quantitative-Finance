// One static page per journal paper in Library → Academic papers → New journal papers (scripts/site/journal_pages.mjs).
import { journalRoutes } from '../../../../../scripts/site/journal_pages.mjs'

export default { paths: () => journalRoutes('en') }
