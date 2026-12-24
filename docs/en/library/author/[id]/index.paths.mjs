// One static page per author of the Chinese journals' papers (Research → Finance & economics journals; scripts/site/author_pages.mjs).
import { authorRoutes } from '../../../../../scripts/site/author_pages.mjs'

export default { paths: () => authorRoutes('en') }
