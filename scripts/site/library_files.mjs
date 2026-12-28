// Library PDFs served from the site itself (quant.hfthnu.com/files/<repo path>), so readers open
// them in the browser's own PDF viewer instead of going through GitHub, which is slow or blocked
// for many readers in mainland China.
//
//   - Only the server build hosts them (build_dual.mjs sets SITE_FILES=1 there). The GitHub Pages
//     build keeps linking to GitHub: Pages sites have a 1 GB limit.
//   - The PDFs are not part of the site build. scripts/site/stage_files.mjs links them into a
//     separate folder, and deploy_server.sh syncs that folder to <webroot>/files/ on its own,
//     so the daily site artifact stays small.
//   - Folders in NOT_HOSTED are never copied to the server (content without permission to
//     republish); their links stay on GitHub.
//
// No imports: stage_files.mjs runs in the deploy job, which installs no packages, and the reader
// page (theme/components/library/PdfReader.vue) uses it in the browser.

export const FILES_DIR = 'files'
export const HOSTED_ROOTS = ['资料/卖方金工研报/', '论文/']
// Reproduction code: every file is served (notebooks, scripts, small data), read on /library/code.
export const CODE_ROOT = '资料/研报复现代码/'
// Every library PDF is hosted (user's decision, 2026-12-12). A folder listed here would keep its
// links on GitHub only.
export const NOT_HOSTED = []

/** Whether the repository file at `path` ('资料/卖方金工研报/x/y.pdf' or its parts) is served from /files/: library PDFs, and every file of the reproduction code. */
export function isHosted(path) {
  const p = Array.isArray(path) ? path.join('/') : String(path)
  if (p.split('/').some((part) => part === '..' || part === '.' || part === '')) return false
  if (p.startsWith(CODE_ROOT)) return !/(^|\/)\.DS_Store$/.test(p)
  if (!/\.pdf$/i.test(p)) return false
  return HOSTED_ROOTS.some((root) => p.startsWith(root)) && !NOT_HOSTED.some((dir) => p.startsWith(dir))
}

/** Whether this build serves the PDFs itself (the server build). */
export const hostingFiles = (env = process.env) => env.SITE_FILES === '1'

/** The site link to a hosted file: `${base}files/<each part URL-encoded>`. */
export function filesHref(path, base = '/') {
  const parts = Array.isArray(path) ? path : String(path).split('/')
  return `${base}${FILES_DIR}/${parts.map(encodeURIComponent).join('/')}`
}

/**
 * 登录墙样稿：托管 PDF 第一页的图（scripts/site/pdf_covers.mjs 生成）：`${base}pdf-covers/<同样的路径>.jpg`。
 * 不放在 files/ 下面：每日同步会删掉 files/ 里多出来的文件。
 */
export const COVERS_DIR = 'pdf-covers'
export function coverHref(path, base = '/') {
  const parts = String(path).replace(/\.pdf$/i, '.jpg').split('/')
  return `${base}${COVERS_DIR}/${parts.map(encodeURIComponent).join('/')}`
}

/** The reader page's query for a repository file: '?f=资料/…/x.pdf' with each part URL-encoded. */
export function readerQuery(path) {
  const parts = Array.isArray(path) ? path : String(path).split('/')
  return `?f=${parts.map(encodeURIComponent).join('/')}`
}

/** The code page's query for a reproduction-code folder: '?d=资料/研报复现代码/择时/X'. */
export function codeQuery(dir) {
  return `?d=${String(dir).replace(/\/$/, '').split('/').map(encodeURIComponent).join('/')}`
}

/**
 * Where a link to the repository file should point in this build: the site's own copy when the
 * server build hosts it, else `fallback` (its GitHub page).
 */
export function pdfHref(path, fallback, { env = process.env, base = env.SITE_BASE || '/' } = {}) {
  return hostingFiles(env) && isHosted(path) ? filesHref(path, base.endsWith('/') ? base : `${base}/`) : fallback
}
