import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { batchStart, decide, batchDone, runsToInspect, KEY_JOBS } from '../../arxiv_radar/batch_guard.mjs'

const at = iso => new Date(iso)
const run = (id, started, conclusion = 'success') => ({ id, status: 'completed', conclusion, run_started_at: started })
const job = (name, conclusion = 'success') => ({ name, conclusion })

test('the batch starts at the latest 01:30 UTC', () => {
  assert.equal(batchStart(at('2026-12-04T03:10:00Z')).toISOString(), '2026-12-04T01:30:00.000Z')
  assert.equal(batchStart(at('2026-12-04T01:29:00Z')).toISOString(), '2026-12-03T01:30:00.000Z')
  assert.equal(batchStart(at('2026-12-04T23:00:00Z')).toISOString(), '2026-12-04T01:30:00.000Z')
})

test('an automatic run is skipped only when this batch already succeeded', () => {
  const now = at('2026-12-04T15:00:00Z')
  // The server's 03:10 run succeeded; the late schedule at 15:00 stops.
  assert.equal(decide({ runs: [run(2, '2026-12-04T03:10:05Z')], now, currentRunId: 3 }).run, false)
  // Yesterday's late schedule ran at 20:43, before today's batch: today still runs.
  assert.equal(decide({ runs: [run(1, '2026-12-03T20:43:00Z')], now: at('2026-12-04T03:10:00Z'), currentRunId: 3 }).run, true)
  // A failed run does not count.
  assert.equal(decide({ runs: [run(2, '2026-12-04T03:10:05Z', 'failure')], now, currentRunId: 3 }).run, true)
  // The current run never counts itself.
  assert.equal(decide({ runs: [run(3, '2026-12-04T03:10:05Z')], now, currentRunId: 3 }).run, true)
  assert.equal(decide({ runs: [], now }).run, true)
})

test('a run whose key jobs succeeded counts, even if only the mirror failed (2026-12-05)', () => {
  const now = at('2026-12-05T11:56:01Z')
  const failedMirror = [job('guard'), job('build'), job('publish-data'), job('deploy-site / build'), job('deploy-site / deploy-pages', 'failure'), job('deploy-site / deploy-server'), job('commit-readme', 'skipped')]
  const runs = [run(47471701636, '2026-12-05T03:10:03Z', 'failure')]
  // The 03:10 run fetched, published and deployed the main site; only GitHub Pages failed.
  assert.deepEqual(runsToInspect({ runs, now, currentRunId: 47516975046 }).map(r => r.id), [47471701636])
  const decision = decide({ runs, now, currentRunId: 47516975046, jobsOf: { 47471701636: failedMirror } })
  assert.equal(decision.run, false)
  assert.match(decision.reason, /key jobs succeeded; run failure/)
  // A key job that failed (here: the main site) means the batch is not done.
  for (const name of KEY_JOBS) {
    const jobs = failedMirror.map(j => (j.name === name ? job(name, 'failure') : j))
    assert.equal(batchDone(runs[0], jobs), false, name)
    assert.equal(decide({ runs, now, currentRunId: 1, jobsOf: { 47471701636: jobs } }).run, true, name)
  }
  // Without the jobs (not looked up, or the API gave none) a failed run does not count.
  assert.equal(decide({ runs, now, currentRunId: 1 }).run, true)
  // A run still in progress, or from before this batch, is not inspected.
  assert.deepEqual(runsToInspect({ runs: [{ ...runs[0], status: 'in_progress' }, run(9, '2026-12-04T20:00:00Z', 'failure')], now }), [])
})

test('the daily workflow guards automatic runs and skips the rest of the chain', () => {
  const daily = parse(readFileSync(new URL('../../../.github/workflows/daily-arxiv.yml', import.meta.url), 'utf8'))
  const cron = daily.on.schedule[0].cron
  assert.notEqual(cron.split(' ')[0], '0', 'schedule avoids the top of the hour')
  assert.equal(daily.on.workflow_dispatch.inputs.auto.type, 'boolean')
  assert.equal(daily.on.workflow_dispatch.inputs.auto.default, false)
  assert.equal(daily.jobs.guard.permissions.actions, 'read')
  assert.ok(daily.jobs.guard.steps.some(step => (step.run || '').includes('batch_guard.mjs')))
  assert.equal(daily.jobs.build.needs, 'guard')
  assert.equal(daily.jobs.build.if, "needs.guard.outputs.run == 'true'")
  assert.equal(daily.concurrency.group, 'radar-data')
  // The key jobs the guard looks for exist under those names.
  const deploy = parse(readFileSync(new URL('../../../.github/workflows/deploy-site.yml', import.meta.url), 'utf8'))
  const names = [...Object.keys(daily.jobs), ...Object.keys(deploy.jobs).map(j => `deploy-site / ${j}`)]
  assert.equal(daily.jobs['deploy-site'].uses, './.github/workflows/deploy-site.yml')
  for (const name of KEY_JOBS) assert.ok(names.includes(name), name)
})

test('the 09:40 Beijing server trigger and the 09:47 schedule fall in the same batch (2026-12-28)', () => {
  const wf = parse(readFileSync(new URL('../../../.github/workflows/daily-arxiv.yml', import.meta.url), 'utf8'))
  assert.equal(wf.on.schedule[0].cron, '47 1 * * *')
  // The server run at 01:40 UTC did the batch; the schedule at 01:47 and the old 03:10 trigger stop.
  const done = [run(2, '2026-12-29T01:40:20Z')]
  assert.equal(decide({ runs: done, now: at('2026-12-29T01:47:00Z'), currentRunId: 3 }).run, false)
  assert.equal(decide({ runs: done, now: at('2026-12-29T03:10:00Z'), currentRunId: 4 }).run, false)
  // The next morning is a new batch.
  assert.equal(decide({ runs: done, now: at('2026-12-30T01:40:00Z'), currentRunId: 5 }).run, true)
})
