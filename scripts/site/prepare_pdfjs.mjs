// Copies PDF.js's character maps and standard fonts into docs/public/pdfjs/ so the reader page
// (theme/components/library/PdfReader.vue) loads them from the site itself: Chinese reports need
// the character maps, and a CDN is not reliable for readers in mainland China. About 2.5 MB.
// Also the PDF.js worker (legacy build, as in theme/components/library/pdfEngine.js), renamed from
// .mjs to .js with the version in its name, into docs/public/assets/: the server lets browsers keep
// /assets/ for a year, so a reader downloads it once per PDF.js version. The main site's nginx serves .mjs as a download
// (application/octet-stream), and browsers refuse to run a worker sent that way.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
const root = fileURLToPath(new URL('../../', import.meta.url))
const from = join(root, 'node_modules', 'pdfjs-dist')
const to = join(root, 'docs', 'public', 'pdfjs')
if (!existsSync(from)) { console.error('pdfjs-dist is not installed; run npm ci'); process.exit(1) }
rmSync(to, { recursive: true, force: true })
for (const dir of ['cmaps', 'standard_fonts']) cpSync(join(from, dir), join(to, dir), { recursive: true })
const { version } = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'))
const assets = join(root, 'docs', 'public', 'assets')
mkdirSync(assets, { recursive: true })
for (const name of readdirSync(assets)) if (name.startsWith('pdf.worker.')) rmSync(join(assets, name))
cpSync(join(from, 'legacy', 'build', 'pdf.worker.min.mjs'), join(assets, `pdf.worker.legacy.min.${version}.js`))
console.log(`pdfjs: cmaps and standard fonts -> docs/public/pdfjs/, worker ${version} -> docs/public/assets/`)
