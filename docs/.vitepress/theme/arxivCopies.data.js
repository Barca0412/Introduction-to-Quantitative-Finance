// arXiv papers this site keeps a copy of (scripts/site/arxiv_copies.mjs), for the reader page:
// { '<arXiv id>': { v, l } }. Only the server build serves the copies; other builds get an empty list.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostingFiles } from '../../../scripts/site/library_files.mjs'
import { copiesById } from '../../../scripts/site/arxiv_copies.mjs'
import { ROOT } from '../../../scripts/site/lib.mjs'

const FILE = join(ROOT, 'data', 'library', 'arxiv_copies.json')

export default {
  watch: ['../../../data/library/arxiv_copies.json'],
  load: () => (hostingFiles() && existsSync(FILE) ? copiesById(JSON.parse(readFileSync(FILE, 'utf8'))) : {}),
}
