// Everything a pull request must pass, in one command: npm run check
//
// The same command runs on GitHub for every pull request (.github/workflows/pr-check.yml), on a
// clean Ubuntu machine with Node.js 20 and Python 3.11. Running it locally first saves a round
// trip. It first checks the environment, so a missing tool is reported as a setup problem rather
// than as a failing test:
//   exit 0  every check passed
//   exit 1  a check failed (the code or the data needs fixing)
//   exit 2  the environment is not ready (Node.js, Python or their packages); see the message
//
// Python: the first of $PYTHON, python3 and python that is 3.11 or newer. Its packages come from
// scripts/arxiv_radar/requirements.txt and scripts/news/requirements.txt.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const NODE_MAJOR = 20
const PYTHON_MIN = [3, 11]
// import name -> package name in the requirements files
const PY_MODULES = {
  yaml: 'pyyaml', numpy: 'numpy', pyarrow: 'pyarrow', aiohttp: 'aiohttp', arxiv: 'arxiv',
  dateutil: 'python-dateutil', dotenv: 'python-dotenv', huggingface_hub: 'huggingface_hub',
  plotly: 'plotly', requests: 'requests', feedparser: 'feedparser',
}
const PIP_INSTALL = 'python3 -m pip install -r scripts/arxiv_radar/requirements.txt -r scripts/news/requirements.txt'

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts })

// ---- 1. Environment -------------------------------------------------------------------------
function environment() {
  const problems = []
  const major = Number(process.versions.node.split('.')[0])
  if (major < NODE_MAJOR) problems.push(`Node.js ${process.versions.node} 太旧，需要 ${NODE_MAJOR} 或更新（网站部署用 ${NODE_MAJOR}）。`)
  if (!existsSync(join(ROOT, 'node_modules', 'vitepress'))) problems.push('还没装 Node 依赖：在仓库根目录运行 npm ci。')

  let python = null
  const tooOld = []
  for (const cmd of [process.env.PYTHON, 'python3', 'python'].filter(Boolean)) {
    const out = run(cmd, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'])
    if (out.status !== 0) continue
    const [a, b] = out.stdout.trim().split('.').map(Number)
    if (a > PYTHON_MIN[0] || (a === PYTHON_MIN[0] && b >= PYTHON_MIN[1])) { python = { cmd, version: `${a}.${b}` }; break }
    tooOld.push(`${cmd} 是 Python ${a}.${b}`)
  }
  if (!python) {
    const found = tooOld.length ? `（${tooOld.join('，')}）` : ''
    problems.push(`需要 Python ${PYTHON_MIN.join('.')} 或更新${found}。装好后再运行，或用 PYTHON=<路径> npm run check 指定。`)
  }
  if (python) {
    const probe = `import importlib.util as u\nfor m in ${JSON.stringify(Object.keys(PY_MODULES))}:\n    print(m) if u.find_spec(m) is None else None`
    const missing = run(python.cmd, ['-c', probe]).stdout.split('\n').filter(Boolean)
    if (missing.length) problems.push(`Python 缺这些包：${missing.map((m) => PY_MODULES[m]).join('、')}。运行：${PIP_INSTALL.replace('python3', python.cmd)}`)
  }
  return { problems, python }
}

// ---- 2. Checks --------------------------------------------------------------------------------
// Every folder under scripts/ with test_*.py files. A folder named tests/ is a package run from
// the repository root; the others (the server scripts under scripts/site/) run from their folder.
function pythonSuites(dir = join(ROOT, 'scripts')) {
  const out = []
  const entries = readdirSync(dir, { withFileTypes: true })
  if (entries.some((e) => e.isFile() && /^test_.*\.py$/.test(e.name))) out.push(dir)
  for (const e of entries) if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '__pycache__') out.push(...pythonSuites(join(dir, e.name)))
  return out
}

function checks(python) {
  const list = [
    { name: '网站测试（npm run test:site）', cmd: process.execPath, args: ['--test', ...readdirSync(join(ROOT, 'scripts/site/test')).filter((f) => f.endsWith('.test.mjs')).map((f) => join('scripts/site/test', f))] },
    { name: '资源清单格式（npm run registry:check）', cmd: process.execPath, args: ['scripts/site/gen_resources.mjs', '--check'] },
  ]
  for (const dir of pythonSuites()) {
    const rel = relative(ROOT, dir).split(sep).join('/')
    const pkg = dir.endsWith(`${sep}tests`)
    list.push({
      name: `Python 测试（${rel}）`,
      cmd: python.cmd,
      args: pkg ? ['-m', 'unittest', 'discover', '-s', rel, '-t', '.'] : ['-m', 'unittest', 'discover', '-p', 'test_*.py'],
      cwd: pkg ? ROOT : dir,
    })
  }
  return list
}

// ---- main -----------------------------------------------------------------------------------
const { problems, python } = environment()
console.log(`环境：Node.js ${process.versions.node}${python ? `，${python.cmd}（Python ${python.version}）` : ''}`)
if (problems.length) {
  console.log('\n环境还没准备好，没有开始检查：')
  for (const p of problems) console.log(`  - ${p}`)
  console.log('\n这不代表你的改动有问题。准备好环境后再运行；实在装不上，可以直接提 PR，GitHub 会在统一的环境里跑同样的检查。')
  process.exit(2)
}

const results = []
for (const c of checks(python)) {
  const started = Date.now()
  process.stdout.write(`\n▶ ${c.name}\n`)
  const out = run(c.cmd, c.args, { cwd: c.cwd || ROOT, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } })
  const ok = out.status === 0
  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  // Passing checks stay short; a failing one prints its whole output.
  const text = `${out.stdout || ''}${out.stderr || ''}`.trim()
  if (ok) console.log(`  ✓ 通过（${seconds} 秒）${summary(text)}`)
  else console.log(`  ✗ 没通过（${seconds} 秒）\n\n${text}\n`)
  results.push({ ...c, ok })
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 项检查通过。`)
if (failed.length) {
  console.log('没通过的：')
  for (const r of failed) console.log(`  - ${r.name}`)
  process.exit(1)
}

function summary(text) {
  const node = text.match(/ℹ tests (\d+)/)
  if (node) return `，${node[1]} 项`
  const py = text.match(/Ran (\d+) tests?/)
  return py ? `，${py[1]} 项` : ''
}
