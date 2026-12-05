// Decide whether an automatic run of the daily Radar workflow should go ahead.
//
// GitHub's `schedule` trigger has been starting this workflow 8–23 hours late (and
// sometimes not at all), so the server also triggers it at a fixed time with
// `auto: true`. Either trigger may come first. The later one should not repeat
// the work: if a run of this workflow already did today's batch after the latest
// arXiv announcement, the automatic run stops here.
//
// "Did the batch" means the jobs that matter succeeded (KEY_JOBS): the data was
// fetched and published, and the main site was deployed. The GitHub Pages mirror
// and the README status line are left out: when only they fail, the whole run is
// marked failed, but running the batch again would not help them (2026-12-05).
//
// arXiv announces new papers at 20:00 US Eastern, which is 00:00 or 01:00 UTC.
// A run that started after 01:30 UTC has seen that batch.
//
// Manual runs (without `auto`) always go ahead; the workflow does not call this
// script for them. If the GitHub API cannot be read, the run goes ahead too:
// a duplicate run costs a little, a missed day is worse.

import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const CUTOFF_UTC = { hour: 1, minute: 30 }
// Jobs of daily-arxiv.yml that must all succeed for a batch to count as done.
export const KEY_JOBS = ['build', 'publish-data', 'deploy-site / deploy-server']

/** Start of the arXiv batch that is current at `now` (the latest 01:30 UTC). */
export function batchStart(now) {
  const start = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), CUTOFF_UTC.hour, CUTOFF_UTC.minute))
  if (now < start) start.setUTCDate(start.getUTCDate() - 1)
  return start
}

/** Whether a run did its batch: it succeeded, or every key job did (`jobs` of its latest attempt). */
export function batchDone(run, jobs = []) {
  if (run.conclusion === 'success') return true
  return KEY_JOBS.every(name => jobs.some(j => j.name === name && j.conclusion === 'success'))
}

/**
 * @param {{ runs: Array<{id:number, status?:string, conclusion:string|null, run_started_at:string}>, now: Date, currentRunId?: number, jobsOf?: Record<number, Array<{name:string, conclusion:string|null}>> }} input
 * @returns {{ run: boolean, reason: string }}
 */
export function decide({ runs, now, currentRunId, jobsOf = {} }) {
  const start = batchStart(now)
  const done = runs.find(r =>
    r.id !== currentRunId && (r.status ?? 'completed') === 'completed' && new Date(r.run_started_at) >= start &&
    batchDone(r, jobsOf[r.id]))
  if (done) {
    const how = done.conclusion === 'success' ? 'already succeeded' : `already did the batch (key jobs succeeded; run ${done.conclusion})`
    return { run: false, reason: `run ${done.id} ${how} at ${done.run_started_at}, after this batch started (${start.toISOString()})` }
  }
  return { run: true, reason: `no run has done this batch since it started (${start.toISOString()})` }
}

/** Runs of this batch that did not succeed as a whole: their jobs are worth a look. */
export const runsToInspect = ({ runs, now, currentRunId }) => {
  const start = batchStart(now)
  return runs.filter(r => r.id !== currentRunId && r.status === 'completed' && r.conclusion !== 'success' && new Date(r.run_started_at) >= start)
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY
  const token = process.env.GH_TOKEN
  const currentRunId = Number(process.env.GITHUB_RUN_ID)
  const output = process.env.GITHUB_OUTPUT
  let result
  try {
    const api = async path => {
      const res = await fetch(`https://api.github.com/repos/${repo}/actions/${path}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      })
      if (!res.ok) throw new Error(`GitHub API ${res.status}`)
      return res.json()
    }
    const { workflow_runs: runs } = await api('workflows/daily-arxiv.yml/runs?status=completed&per_page=20')
    const now = new Date()
    const jobsOf = {}
    for (const r of runsToInspect({ runs, now, currentRunId })) {
      jobsOf[r.id] = (await api(`runs/${r.id}/jobs?filter=latest&per_page=50`)).jobs
    }
    result = decide({ runs, now, currentRunId, jobsOf })
  } catch (error) {
    console.log(`::warning title=Batch guard::could not read earlier runs (${error.message}); running anyway`)
    result = { run: true, reason: 'earlier runs could not be read' }
  }
  console.log(`${result.run ? 'Run' : 'Skip'}: ${result.reason}`)
  if (output) appendFileSync(output, `run=${result.run}\n`)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main()
