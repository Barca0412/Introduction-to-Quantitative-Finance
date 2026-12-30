// The site build runs as separate workflow steps, one per part of build_dual.mjs, in order.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { PARTS } from '../build_dual.mjs'

test('deploy-site.yml runs every part of the build as its own step, in order', () => {
  const { steps } = parse(readFileSync(new URL('../../../.github/workflows/deploy-site.yml', import.meta.url), 'utf8')).jobs.build
  const ran = steps.map((s) => (s.run || '').match(/^npm run docs:build:dual -- (\w+)$/)?.[1]).filter(Boolean)
  assert.deepEqual(ran, PARTS)
  // No step runs the whole build at once: its progress would be invisible again.
  assert.ok(!steps.some((s) => /docs:build:dual\s*$/.test(s.run || '')))
  // The switches of the build belong to the step that builds.
  const build = steps.find((s) => /docs:build:dual -- build$/.test(s.run || ''))
  for (const name of ['SITE_ACCOUNT', 'VITE_SKILLS_SOON', 'VITE_SKILLS_LIVE_AT', 'VITE_HOSTED_AGENT', 'NODE_OPTIONS', 'PAGE_DATES_PREVIOUS']) assert.ok(name in build.env, name)
  // The upload of the two folders comes after the last part.
  const last = steps.findIndex((s) => /docs:build:dual -- redirects$/.test(s.run || ''))
  assert.ok(steps.findIndex((s) => String(s.with?.path || '').includes('.site-build/pages')) > last)
})
