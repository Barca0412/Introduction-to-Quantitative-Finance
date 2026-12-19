// One static page per AI × finance paper that is not on the paper radar (scripts/site/paper_library.mjs).
import { libraryRoutes } from '../../../../scripts/site/paper_library.mjs'

export default { paths: () => libraryRoutes('en') }
