// Copies PDF.js's character maps and standard fonts into docs/public/pdfjs/ so the reader page
// (theme/components/library/PdfReader.vue) loads them from the site itself: Chinese reports need
// the character maps, and a CDN is not reliable for readers in mainland China. About 2.5 MB.
import { cpSync, existsSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
const root = fileURLToPath(new URL('../../', import.meta.url))
const from = join(root, 'node_modules', 'pdfjs-dist')
const to = join(root, 'docs', 'public', 'pdfjs')
if (!existsSync(from)) { console.error('pdfjs-dist is not installed; run npm ci'); process.exit(1) }
rmSync(to, { recursive: true, force: true })
for (const dir of ['cmaps', 'standard_fonts']) cpSync(join(from, dir), join(to, dir), { recursive: true })
console.log('pdfjs: cmaps and standard fonts -> docs/public/pdfjs/')
