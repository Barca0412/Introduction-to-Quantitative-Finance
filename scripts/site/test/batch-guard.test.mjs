import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { batchStart, decide } from '../../arxiv_radar/batch_guard.mjs'

const at = iso => new Date(iso)
const run = (id, started, conclusion = 'success') => ({ id, conclusion, run_started_at: started })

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
})
