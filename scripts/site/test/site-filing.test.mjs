import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { FILING } from '../../../docs/.vitepress/theme/siteFiling.mjs'

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8')

test('filing numbers show on the main-site build only', () => {
  assert.match(read('scripts/site/build_dual.mjs'), /SITE_FILING: name === 'server' \? 'cn' : ''/)
  // Sign-in is switched on for the server build alone, and only by the repository variable.
  assert.match(read('scripts/site/build_dual.mjs'), /VITE_ACCOUNT: name === 'server' && \(process\.env\.SITE_ACCOUNT \|\| ''\)\.trim\(\) === 'live' \? 'live' : 'off'/)
  const workflow = read('.github/workflows/deploy-site.yml')
  assert.match(workflow, /SITE_ACCOUNT: \$\{\{ vars\.SITE_ACCOUNT \}\}/)
  assert.match(workflow, /VITE_SKILLS_SOON: \$\{\{ vars\.SKILLS_SOON \}\}/)
  assert.match(workflow, /VITE_SKILLS_LIVE_AT: \$\{\{ vars\.SKILLS_LIVE_AT \}\}/)
  assert.doesNotMatch(workflow, /^\s+VITE_ACCOUNT:/m)
  assert.match(read('docs/.vitepress/config.ts'), /__SITE_FILING__: JSON\.stringify\(process\.env\.SITE_FILING === 'cn'\)/)
  assert.match(read('docs/.vitepress/theme/components/SiteFooter.vue'), /v-if="showFiling"/)
})

test('filing numbers and links match the main domain hfthnu.com', () => {
  assert.equal(FILING.icp, '湘ICP备2026042781号-1')
  assert.equal(FILING.icpUrl, 'https://beian.miit.gov.cn/')
  const code = FILING.mps.match(/(\d{14})/)[1]
  assert.equal(FILING.mpsUrl, `https://beian.mps.gov.cn/#/query/webSearch?code=${code}`)
})
