// One static page per author of the Chinese journals' papers (研究 → 金融经济期刊与工作论文; scripts/site/author_pages.mjs).
import { authorRoutes } from '../../../../scripts/site/author_pages.mjs'

export default { paths: () => authorRoutes('zh') }
