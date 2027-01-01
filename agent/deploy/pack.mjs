// Builds the one file that goes to the server: the program, its locked dependencies
// and the installer. The server needs no npm and no access to the npm registry.
//   node agent/deploy/pack.mjs [OUT_DIR]      default: .site-build/
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEntry } from '../entry.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
export const DEPLOY = ['install.sh', 'switch-account.sh', 'finpaperradar.service', 'finpaperradar-register.service', 'finpaperradar-account.service', 'README.md', 'nginx/log.conf', 'nginx/locations.conf', 'nginx/proxy.conf'].map(f => 'agent/deploy/' + f)
/** The commands the package carries. register.mjs and account.mjs run only beside the login service (see README). */
export const ENTRIES = ['agent/server.mjs', 'agent/usage.mjs', 'agent/register.mjs', 'agent/account.mjs', 'agent/gaps.mjs']

/** The files the program imports from this repository, starting from its two commands. */
export function sources(entries) {
  const seen = new Set()
  const visit = file => {
    if (seen.has(file)) return
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    for (const [, spec] of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) visit(resolve(dirname(file), spec))
    // A data file a module reads beside itself (new URL('./list.txt', import.meta.url)) travels too:
    // on 2027-01-01 the list of throwaway mail domains was left out of the package.
    for (const [, spec] of text.matchAll(/new URL\(\s*['"](\.{1,2}\/[^'"]+\.(?:txt|json|csv))['"]\s*,\s*import\.meta\.url\s*\)/g)) {
      const data = resolve(dirname(file), spec)
      if (existsSync(data)) seen.add(data)
    }
  }
  entries.forEach(entry => visit(resolve(root, entry)))
  return [...seen].map(file => relative(root, file)).sort()
}

function pack(out) {
  const stage = mkdtempSync(join(tmpdir(), 'finpaperradar-'))
  try {
    const top = join(stage, 'finpaperradar')
    const files = [...sources(ENTRIES), 'agent/package.json', 'agent/package-lock.json',
      ...DEPLOY]
    for (const file of files) { mkdirSync(dirname(join(top, file)), { recursive: true }); cpSync(join(root, file), join(top, file)) }
    const { version } = JSON.parse(readFileSync(join(root, 'agent/package.json'), 'utf8'))
    const hash = createHash('sha256')
    for (const file of files) hash.update(file + '\0').update(readFileSync(join(root, file)))
    const release = version + '-' + hash.digest('hex').slice(0, 8)
    writeFileSync(join(top, 'RELEASE'), release + '\n')
    execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'], { cwd: join(top, 'agent'), stdio: ['ignore', 'ignore', 'inherit'] })
    // The server may be another kind of machine than this one: nothing compiled may travel.
    const native = readdirSync(join(top, 'agent/node_modules'), { recursive: true }).filter(f => String(f).endsWith('.node'))
    if (native.length) throw new Error('Compiled files in the dependencies: ' + native.join(', '))
    // The package is started once here, before it can reach a server (smoke.mjs says what is tried).
    try { execFileSync(process.execPath, [fileURLToPath(new URL('./smoke.mjs', import.meta.url)), top, ...files.filter(f => f.endsWith('.mjs'))], { stdio: ['ignore', 'inherit', 'inherit'] }) }
    catch { throw new Error('The package does not run: nothing was built.') }
    mkdirSync(out, { recursive: true })
    const file = join(out, 'finpaperradar-' + release + '.tgz')
    execFileSync('tar', ['--no-xattrs', '-czf', file, '-C', stage, 'finpaperradar'], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
    console.log(file)
    console.log((statSync(file).size / 1e6).toFixed(1) + ' MB, ' + files.length + ' files of this repository, sha256 ' + createHash('sha256').update(readFileSync(file)).digest('hex'))
  } finally { rmSync(stage, { recursive: true, force: true }) }
}

if (isEntry(import.meta.url)) pack(resolve(process.argv[2] || join(root, '.site-build')))
