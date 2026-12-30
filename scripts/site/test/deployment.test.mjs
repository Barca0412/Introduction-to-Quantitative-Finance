import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
const workflow = parse(readFileSync(new URL('../../../.github/workflows/deploy-site.yml', import.meta.url), 'utf8'))
const daily = parse(readFileSync(new URL('../../../.github/workflows/daily-arxiv.yml', import.meta.url), 'utf8'))
test('reusable deployment receives its explicit key and publishes independent targets', () => {
  assert.ok('DEPLOY_SSH_KEY' in workflow.on.workflow_call.secrets)
  assert.equal(daily.jobs['deploy-site'].secrets.DEPLOY_SSH_KEY, '${{ secrets.DEPLOY_SSH_KEY }}')
  assert.equal(workflow.jobs['deploy-pages'].needs, 'build')
  assert.equal(workflow.jobs['deploy-server'].needs, 'build')
  assert.equal(workflow.concurrency.group, 'site-release')
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  assert.ok(!workflow.jobs.build.steps.some(step => /(?:configure-pages|upload-pages-artifact|deploy-pages)@/.test(step.uses || '')))
  const pages = workflow.jobs['deploy-pages'].steps
  assert.ok(pages.some(step => step.uses === 'actions/configure-pages@v5'))
  assert.ok(pages.some(step => step.uses === 'actions/upload-pages-artifact@v3'))
  for (const name of ['deploy-pages', 'deploy-server']) {
    const steps = workflow.jobs[name].steps
    assert.equal(steps.find(step => step.uses === 'actions/checkout@v4').with.ref, '${{ needs.build.outputs.source_ref }}')
    assert.equal(steps.find(step => step.uses === 'actions/download-artifact@v4').with.name, '${{ needs.build.outputs.artifact_name }}')
    assert.ok(steps.some(step => (step.run || '').includes('check_release_freshness.py')))
  }
})
test('a failed Pages deploy is tried once more, and a second failure still fails the job', () => {
  const job = workflow.jobs['deploy-pages']
  const tries = job.steps.filter(step => step.uses === 'actions/deploy-pages@v4')
  assert.equal(tries.length, 2)
  const [first, second] = tries
  assert.equal(first['continue-on-error'], true)
  assert.equal(second.if, `steps.${first.id}.outcome == 'failure'`)
  assert.ok(!second['continue-on-error'])
  assert.deepEqual(second.with, first.with)
  const upload = job.steps.find(step => step.uses === 'actions/upload-pages-artifact@v3')
  assert.equal(upload.with.name, first.with.artifact_name)
  for (const step of tries) assert.ok(job.environment.url.includes(`steps.${step.id}.outputs.page_url`))
})
test('server verification compares the exact public manifest', () => {
  const script = readFileSync(new URL('../verify_deployment.py', import.meta.url), 'utf8')
  assert.match(script, /hashlib.sha256\(actual\).*digest/)
  for (const path of ['/en/', '/en/arxiv/', '/en/arxiv/papers', '/en/about']) assert.ok(script.includes(`'${path}'`), `verify_deployment.py checks ${path}`)
  const deploy = readFileSync(new URL('../deploy_server.sh', import.meta.url), 'utf8')
  assert.match(deploy, /StrictHostKeyChecking=yes/)
  assert.doesNotMatch(deploy, /StrictHostKeyChecking=no|set -x/)
  // Every build rewrites every file: the site sync must compare contents, not modification times.
  const siteSyncs = deploy.split('\n').filter(line => /^rsync .*--exclude=\/files\//.test(line))
  // One pass, no separate dry run; the change list still goes to the job log.
  assert.equal(siteSyncs.length, 1)
  assert.match(siteSyncs[0], / --checksum /)
  assert.match(siteSyncs[0], / --itemize-changes /)
  // The previous build's files stay until the new ones are in place: no plain --delete on the site sync.
  assert.match(siteSyncs[0], / --delete-delay /)
  assert.doesNotMatch(siteSyncs[0], / --delete /)
  assert.doesNotMatch(deploy, /--dry-run/)
})
test('deployment verification rejects old UI even with the correct data manifest', async () => {
  const root = await mkdtemp(join(tmpdir(), 'quant-deploy-test-'))
  const pages = ['/', '/tutorials/', '/library/', '/library/opensource', '/contact', '/arxiv/', '/arxiv/papers', '/arxiv/trends', '/arxiv/people', '/arxiv/about',
    '/en/', '/en/arxiv/', '/en/arxiv/papers', '/en/about']
  const files = new Map(pages.map(path => [path, `<html><body>${path}: new UI</body></html>`]))
  files.set('/arxiv-data/manifest.json', JSON.stringify({ latest_published_date: '2026-11-14' }))
  files.set('/build-info.json', JSON.stringify({ commit: 'tested-commit', base: '/' }))
  for (const [path, contents] of files) {
    const name = path.endsWith('.json') ? path : path.endsWith('/') ? path + 'index.html' : path + '.html'
    const target = join(root, name)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, contents)
  }
  let oldUi = null
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname
    res.setHeader('Content-Type', path.endsWith('.json') ? 'application/json' : 'text/html')
    res.end(oldUi === path ? '<html>old UI</html>' : files.get(path))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const verify = () => new Promise(resolve => {
    const child = spawn(process.env.SITE_PYTHON || 'python3', ['scripts/site/verify_deployment.py', root, `http://127.0.0.1:${server.address().port}`])
    let output = ''
    child.stdout.on('data', data => output += data)
    child.stderr.on('data', data => output += data)
    child.on('close', code => resolve({ code, output }))
  })
  try {
    const good = await verify()
    assert.equal(good.code, 0, good.output)
    for (const path of ['/', '/en/arxiv/papers']) {
      oldUi = path
      const stale = await verify()
      assert.notEqual(stale.code, 0, `${path} should fail when stale`)
      assert.match(stale.output, new RegExp(`${path}: published page differs`))
    }
  } finally {
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
})
