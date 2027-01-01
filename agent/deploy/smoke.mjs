// Tries a package before it leaves this machine: `node agent/deploy/smoke.mjs DIR [file ...]`, DIR being the
// unpacked package (or this repository). pack.mjs runs it on every package it builds and builds nothing when
// it fails. What runs here is the package, not the working copy beside it: on 2027-01-01 every test passed
// while the package lacked the list of throwaway mail domains, which would have failed each request for a
// sign-in code on the server.
//   1. every module of the package loads (nothing it imports is missing);
//   2. the throwaway-mailbox list is in use;
//   3. the account service starts and answers /healthz.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isEntry } from '../entry.mjs'

function run(args, { cwd, env = {}, until, timeout = 20_000 }) {
  return new Promise(done => {
    const child = spawn(process.execPath, args, { cwd, env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = '', settled = false
    const finish = result => { if (settled) return; settled = true; clearTimeout(timer); child.kill('SIGTERM'); done({ out, err, ...result }) }
    const timer = setTimeout(() => finish({ code: null, timedOut: true }), timeout)
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d; if (until) { const hit = until(err); if (hit) Promise.resolve(hit).then(value => finish({ code: 0, value }), error => finish({ code: 1, err: err + '\n' + (error?.message || error) })) } })
    child.on('error', error => finish({ code: 1, err: String(error) }))
    child.on('exit', code => finish({ code }))
  })
}

/** The problems found, one line each; none when the package is good to go. */
export async function smoke(dir, files) {
  const top = resolve(dir), problems = []
  const modules = files.filter(f => f.endsWith('.mjs'))
  const load = await run(['--input-type=module', '-e',
    `import { pathToFileURL } from 'node:url'; import { resolve } from 'node:path'
     for (const f of JSON.parse(process.argv[1])) { try { await import(pathToFileURL(resolve(f))) } catch (e) { console.log(f + ': ' + (e?.message || e)) } }`,
    JSON.stringify(modules)], { cwd: top })
  if (load.code !== 0 || load.out.trim()) problems.push('modules that do not load: ' + (load.out.trim() || load.err.trim() || 'exit ' + load.code))

  const list = await run(['--input-type=module', '-e',
    `const m = await import(${JSON.stringify(pathToFileURL(join(top, 'agent/disposable.mjs')).href)})
     console.log(JSON.stringify([m.disposableListProblem(), m.isDisposable('a@guerrillamail.com'), m.isDisposable('a@gmail.com')]))`], { cwd: top })
  if (list.out.trim() !== '[null,true,false]') problems.push('the throwaway-mailbox list is not in use: ' + (list.out.trim() || list.err.trim().split('\n')[0]))

  const state = mkdtempSync(join(tmpdir(), 'fpr-smoke-'))
  try {
    const service = await run(['agent/account.mjs', '--port', '0'], {
      cwd: top, env: { FPR_ACCOUNT_STATE_DIR: state, FPR_ACCOUNT_URL: 'http://127.0.0.1/account', FPR_AUTH_ISSUER: 'https://login.invalid/oidc' },
      until: err => { const port = /site sign-in: http:\/\/127\.0\.0\.1:(\d+)/.exec(err)?.[1]; return port && fetch('http://127.0.0.1:' + port + '/healthz').then(r => r.status) },
    })
    if (service.value !== 200) problems.push('the account service does not start: ' + (service.timedOut ? 'no answer in 20 s' : (service.err.trim().split('\n').pop() || 'exit ' + service.code)))
  } finally { rmSync(state, { recursive: true, force: true }) }
  return problems
}

if (isEntry(import.meta.url)) {
  const [dir, ...files] = process.argv.slice(2)
  if (!dir || !files.length) { console.error('usage: node agent/deploy/smoke.mjs DIR file.mjs ...'); process.exit(2) }
  const problems = await smoke(dir, files)
  for (const line of problems) console.error('package check failed: ' + line)
  process.exit(problems.length ? 1 : 0)
}
