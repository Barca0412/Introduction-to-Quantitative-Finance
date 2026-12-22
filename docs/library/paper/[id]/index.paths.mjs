// One static page per journal paper in 研报库 → 学术论文 → 顶刊新论文 (scripts/site/journal_pages.mjs).
import { journalRoutes } from '../../../../scripts/site/journal_pages.mjs'

export default { paths: () => journalRoutes('zh') }
