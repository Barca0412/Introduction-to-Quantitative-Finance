// Decide whether an automatic run of the daily Radar workflow should go ahead.
//
// GitHub's `schedule` trigger has been starting this workflow 8–23 hours late (and
// sometimes not at all), so the server also triggers it at a fixed time with
// `auto: true`. Either trigger may come first. The later one should not repeat
// the work: if a run of this workflow already succeeded after the latest arXiv
// announcement, today's batch is done and the automatic run stops here.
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

/** Start of the arXiv batch that is current at `now` (the latest 01:30 UTC). */
export function batchStart(now) {
  const start = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), CUTOFF_UTC.hour, CUTOFF_UTC.minute))
  if (now < start) start.setUTCDate(start.getUTCDate() - 1)
  return start
}

/**
 * @param {{ runs: Array<{id:number, conclusion:string|null, run_started_at:string}>, now: Date, currentRunId?: number }} input
 * @returns {{ run: boolean, reason: string }}
 */
export function decide({ runs, now, currentRunId }) {
  const start = batchStart(now)
  const done = runs.find(r =>
    r.id !== currentRunId && r.conclusion === 'success' && new Date(r.run_started_at) >= start)
  if (done) {
    return { run: false, reason: `run ${done.id} already succeeded at ${done.run_started_at}, after this batch started (${start.toISOString()})` }
  }
  return { run: true, reason: `no successful run since this batch started (${start.toISOString()})` }
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY
  const token = process.env.GH_TOKEN
  const currentRunId = Number(process.env.GITHUB_RUN_ID)
  const output = process.env.GITHUB_OUTPUT
  let result
  try {
    const url = `https://api.github.com/repos/${repo}/actions/workflows/daily-arxiv.yml/runs?status=success&per_page=20`
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    })
    if (!res.ok) throw new Error(`GitHub API ${res.status}`)
    const { workflow_runs: runs } = await res.json()
    result = decide({ runs, now: new Date(), currentRunId })
  } catch (error) {
    console.log(`::warning title=Batch guard::could not read earlier runs (${error.message}); running anyway`)
    result = { run: true, reason: 'earlier runs could not be read' }
  }
  console.log(`${result.run ? 'Run' : 'Skip'}: ${result.reason}`)
  if (output) appendFileSync(output, `run=${result.run}\n`)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main()
