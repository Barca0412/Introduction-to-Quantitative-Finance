// 登录墙样稿（用户 12-27 定）：给站里托管的每份 PDF 做一张第一页的图（JPEG，宽 800px）。
// 阅读页（PdfReader.vue）没登录时先放这张图，上面盖毛玻璃和登录框，不用等 PDF 下载完才看到内容；
// 登录后才下载 PDF。图放在 <out>/<和 /files/ 下同样的路径>.jpg，网址是 /pdf-covers/…（library_files.mjs 的 coverHref）。
//
//   node scripts/site/pdf_covers.mjs --files <和 /files/ 同样目录结构的文件夹> --out <放图的文件夹>
//   node scripts/site/pdf_covers.mjs --files . --out .site-build/pdf-covers      本机预览：仓库里现有的 PDF
//
// 要装 poppler（pdftoppm）。已经有图、且比 PDF 新的跳过，所以可以每次同步完文件后重跑。
// 上线时：在服务器上对 <webroot>/files/ 跑一遍，--out 放在 files/ 外面（每日同步会删 files/ 里多出来的文件），
// 由网页服务器在 /pdf-covers/ 下提供。

import { execFile } from 'node:child_process'
import { mkdir, readdir, stat } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { promisify } from 'node:util'
import { HOSTED_ROOTS } from './library_files.mjs'

const run = promisify(execFile)

function args(argv) {
  const out = { files: '', out: '', width: 800, quality: 70, jobs: 4 }
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/, '')
    if (key in out) out[key] = typeof out[key] === 'number' ? Number(argv[++i]) : argv[++i]
  }
  if (!out.files || !out.out) throw new Error('用法：node scripts/site/pdf_covers.mjs --files <目录> --out <目录>')
  return out
}

async function* pdfs(dir) {
  let entries = []
  try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) yield* pdfs(full)
    else if (/\.pdf$/i.test(entry.name)) yield full
  }
}

const newer = async (a, b) => {
  try { return (await stat(a)).mtimeMs >= (await stat(b)).mtimeMs } catch { return false }
}

async function main() {
  const opt = args(process.argv.slice(2))
  const todo = []
  let skipped = 0
  for (const root of HOSTED_ROOTS) {
    for await (const pdf of pdfs(join(opt.files, root))) {
      const rel = relative(opt.files, pdf)
      const jpg = join(opt.out, rel.replace(/\.pdf$/i, '.jpg'))
      if (await newer(jpg, pdf)) skipped += 1
      else todo.push({ pdf, jpg, rel })
    }
  }
  let made = 0
  const failed = []
  const worker = async () => {
    for (let item = todo.shift(); item; item = todo.shift()) {
      await mkdir(dirname(item.jpg), { recursive: true })
      try {
        // -singlefile：输出就叫 <前缀>.jpg，不加页码
        await run('pdftoppm', ['-f', '1', '-l', '1', '-singlefile', '-jpeg', '-jpegopt', `quality=${opt.quality}`,
          '-scale-to-x', String(opt.width), '-scale-to-y', '-1', item.pdf, item.jpg.replace(/\.jpg$/, '')], { timeout: 60_000 })
        made += 1
      } catch (error) {
        failed.push(`${item.rel}: ${String(error.stderr || error.message).trim().split('\n')[0]}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, opt.jobs) }, worker))
  console.log(`pdf covers: ${made} made, ${skipped} already there, ${failed.length} failed`)
  for (const line of failed) console.warn(`  failed ${line}`)
}

main().catch((error) => { console.error(error.message); process.exit(1) })
