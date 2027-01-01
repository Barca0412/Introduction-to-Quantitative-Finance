// Rehearses deploy/install.sh on a pretend server: a folder with the server's layout,
// and stand-ins for systemctl, nginx and the user commands. The service itself is real.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import http from 'node:http'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, symlinkSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sources, DEPLOY, ENTRIES } from '../deploy/pack.mjs'
import { writeSnapshot } from '../../scripts/site/public_data.mjs'
import { datasets, EXTRAS } from './fixture.mjs'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const SITE = `server {
    listen 443 ssl;
    server_name quant.hfthnu.com;
    root /var/www/quant;
    location /api/subscribe/ {
        proxy_pass http://127.0.0.1:8731;
    }
}
`
const INCLUDE = 'include /etc/nginx/snippets/finpaperradar-locations.conf;'

const freePort = () => new Promise(done => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })

async function server(t) {
  const R = realpathSync(mkdtempSync(join(tmpdir(), 'fpr-install-')))
  const port = await freePort()
  const at = (...path) => join(R, ...path)
  for (const dir of ['bin', 'etc/nginx/conf.d', 'etc/systemd/system', 'opt/finpaperradar/node/bin', 'var/lib', 'var/www/quant/data']) mkdirSync(at(dir), { recursive: true })
  symlinkSync(process.execPath, at('opt/finpaperradar/node/bin/node'))
  writeFileSync(at('etc/nginx/conf.d/quant.hfthnu.com.conf'), SITE)
  const command = (name, body) => writeFileSync(at('bin', name), '#!/bin/bash\n' + body, { mode: 0o755 })
  for (const name of ['useradd', 'chown']) command(name, 'exit 0\n')
  command('id', '[ "$1" = -u ] && echo 0; exit 0\n')
  command('nginx', `[ -e "${at('nginx-refuses')}" ] && { echo "nginx: [emerg] no" >&2; exit 1; }; exit 0\n`)
  // Starts what the unit file says, with the server's paths moved into the folder.
  command('systemctl', `echo "$*" >> "${at('systemctl.log')}"
stop() { [ -f "${at('pid')}" ] && kill "$(cat "${at('pid')}")" 2>/dev/null; rm -f "${at('pid')}"; }
case "$*" in
  *restart*finpaperradar*) stop
    line="$(sed -n 's/^ExecStart=//p' "${at('etc/systemd/system/finpaperradar.service')}" | sed 's# /var/# ${R}/var/#g; s#--port 8732#--port ${port}#')"
    cd "${at('opt/finpaperradar/current')}" || exit 1
    nohup $line > "${at('service.log')}" 2>&1 & echo $! > "${at('pid')}" ;;
  *disable*finpaperradar*) stop ;;
esac
exit 0
`)
  t.after(() => { spawnSync('bash', [at('bin/systemctl'), 'disable', '--now', 'finpaperradar']); rmSync(R, { recursive: true, force: true }) })

  /** A copy of the package as it would be unpacked on the server. */
  const unpack = (release, change = () => {}) => {
    const top = at('home', release)
    for (const file of [...sources(ENTRIES), 'agent/package.json', ...DEPLOY]) { mkdirSync(dirname(join(top, file)), { recursive: true }); cpSync(join(repo, file), join(top, file)) }
    symlinkSync(join(repo, 'agent/node_modules'), join(top, 'agent/node_modules'))
    writeFileSync(join(top, 'RELEASE'), release + '\n')
    change(top)
    return join(top, 'agent/deploy/install.sh')
  }
  const health = 'http://127.0.0.1:' + port + '/healthz'
  const run = (script, ...args) => {
    const r = spawnSync('bash', [script, ...args], { encoding: 'utf8', timeout: 60_000,
      env: { PATH: at('bin') + ':' + process.env.PATH, HOME: R, FPR_TEST_ROOT: R, FPR_HEALTH: health, FPR_WAIT: '6' } })
    return { status: r.status, text: r.stdout + r.stderr }
  }
  const site = () => readFileSync(at('etc/nginx/conf.d/quant.hfthnu.com.conf'), 'utf8')
  const current = () => readlinkSync(at('opt/finpaperradar/current')).split('/').at(-1)
  return { R, at, port, unpack, run, site, current, health: async () => { const r = await fetch(health); return { status: r.status, ...await r.json() } } }
}

test('installing: look first, install before the site has data, pick the data up later, run twice, take out', { timeout: 120_000 }, async t => {
  const s = await server(t)
  const script = s.unpack('1.0.0-aaaa')
  const look = s.run(script, '--check')
  assert.equal(look.status, 0, look.text)
  assert.match(look.text, /还没有 .*catalog\.json/)
  assert.match(look.text, /会在 .* 前面加一行 include/)
  assert.ok(!existsSync(s.at('opt/finpaperradar/current')) && s.site() === SITE, '--check changes nothing')

  const first = s.run(script)
  assert.equal(first.status, 0, first.text)
  assert.equal(s.current(), '1.0.0-aaaa')
  const early = await s.health()
  assert.deepEqual([early.status, early.ok, early.datasets], [503, false, []], 'running, and says it has no data yet')
  assert.equal(s.site(), SITE.replace('    location /api/subscribe/', '    ' + INCLUDE + '\n    location /api/subscribe/'))

  writeSnapshot(s.at('var/www/quant/data/v1'), datasets(), EXTRAS)
  const now = await s.health()
  assert.deepEqual([now.status, now.ok, now.datasets], [200, true, ['papers', 'meetings', 'reports']], 'no restart needed once the site has published')
  // As nginx forwards it: with the site's host name. By address the service refuses.
  const ask = host => new Promise((done, fail) => http.get({ port: s.port, host: '127.0.0.1', path: '/api/v1/discover_papers?question=LLM+alpha+mining', headers: host ? { Host: host } : {} },
    res => { let text = ''; res.on('data', d => { text += d }).on('end', () => done({ status: res.statusCode, ...JSON.parse(text) })) }).on('error', fail))
  assert.ok((await ask('quant.hfthnu.com')).total >= 1)
  assert.equal((await ask()).status, 421)

  const again = s.run(script)
  assert.equal(again.status, 0, again.text)
  assert.equal(s.site().split(INCLUDE).length, 2, 'the include line is not added twice')

  const out = s.run(script, '--remove')
  assert.equal(out.status, 0, out.text)
  assert.equal(s.site(), SITE, 'the site\'s nginx file is as it was')
  assert.ok(!existsSync(s.at('opt/finpaperradar')) && !existsSync(s.at('etc/nginx/snippets/finpaperradar-proxy.conf')))
  assert.ok(existsSync(s.at('var/lib/finpaperradar/usage')), 'usage records are kept')
})

test('installing: a version that does not start is replaced by the one before, and refused nginx changes are undone', { timeout: 120_000 }, async t => {
  const s = await server(t)
  writeSnapshot(s.at('var/www/quant/data/v1'), datasets(), EXTRAS)
  writeFileSync(s.at('nginx-refuses'), '')
  const good = s.unpack('1.0.0-aaaa')
  const refused = s.run(good)
  assert.equal(refused.status, 1)
  assert.match(refused.text, /已经改回原样/)
  assert.equal(s.site(), SITE)
  assert.ok(!existsSync(s.at('etc/nginx/conf.d/finpaperradar-log.conf')))
  rmSync(s.at('nginx-refuses'))
  assert.equal(s.run(good).status, 0)

  const broken = s.run(s.unpack('1.1.0-bbbb', top => writeFileSync(join(top, 'agent/server.mjs'), 'throw new Error("broken")\n')))
  assert.equal(broken.status, 1)
  assert.match(broken.text, /已经换回 1\.0\.0-aaaa/)
  assert.equal(s.current(), '1.0.0-aaaa')
  for (let i = 0; i < 20; i += 1) { if (await s.health().then(h => h.ok, () => false)) break; await new Promise(done => setTimeout(done, 250)) }
  assert.equal((await s.health()).ok, true, 'the old version answers again')
})

test('the nginx files keep addresses and questions out of every log', () => {
  const read = name => readFileSync(join(repo, 'agent/deploy/nginx', name), 'utf8').replace(/^#.*$/gm, '')
  assert.ok(!/remote_addr|http_x_forwarded|\$request\b|request_uri|\$args|query_string/.test(read('log.conf')))
  assert.match(read('proxy.conf'), /access_log \S+ finpaperradar;/)
  assert.match(read('proxy.conf'), /error_log \S+ crit;/)
  assert.match(read('locations.conf'), /location ~ \\\.md\$ \{ types \{ \} default_type "text\/markdown; charset=utf-8"; \}/)
})

test('the package carries the data files the program reads beside itself', () => {
  assert.ok(sources(ENTRIES).includes('agent/disposable-domains.txt'))
})

test('a package is tried before it is built: good as it is, refused without the throwaway-mailbox list', { timeout: 120_000 }, async t => {
  const { smoke } = await import('../deploy/smoke.mjs')
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const files = sources(ENTRIES)
  const modules = files.filter(f => f.endsWith('.mjs'))
  assert.deepEqual(await smoke(root, modules), [])
  const top = mkdtempSync(join(tmpdir(), 'fpr-smoke-test-'))
  t.after(() => rmSync(top, { recursive: true, force: true }))
  for (const file of [...files, 'agent/package.json']) {
    if (file === 'agent/disposable-domains.txt') continue
    mkdirSync(dirname(join(top, file)), { recursive: true }); cpSync(join(root, file), join(top, file))
  }
  symlinkSync(realpathSync(join(root, 'agent/node_modules')), join(top, 'agent/node_modules'))
  const problems = await smoke(top, modules)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /throwaway-mailbox list is not in use/)
})
