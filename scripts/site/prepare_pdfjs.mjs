// Copies PDF.js's character maps and standard fonts into docs/public/pdfjs/ so the reader page
// (theme/components/library/PdfReader.vue) loads them from the site itself: Chinese reports need
// the character maps, and a CDN is not reliable for readers in mainland China. About 2.5 MB.
// Also the PDF.js worker, renamed from .mjs to .js with the version in its name
// (pdf.worker.min.<version>.js): the main site's nginx serves .mjs as a download
// (application/octet-stream), and browsers refuse to run a worker sent that way.
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
const root = fileURLToPath(new URL('../../', import.meta.url))
const from = join(root, 'node_modules', 'pdfjs-dist')
const to = join(root, 'docs', 'public', 'pdfjs')
if (!existsSync(from)) { console.error('pdfjs-dist is not installed; run npm ci'); process.exit(1) }
rmSync(to, { recursive: true, force: true })
for (const dir of ['cmaps', 'standard_fonts']) cpSync(join(from, dir), join(to, dir), { recursive: true })
const { version } = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'))
cpSync(join(from, 'build', 'pdf.worker.min.mjs'), join(to, `pdf.worker.min.${version}.js`))
console.log(`pdfjs: cmaps, standard fonts and worker ${version} -> docs/public/pdfjs/`)
