import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { FILING } from '../../../docs/.vitepress/theme/siteFiling.mjs'

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8')

test('filing numbers show on the main-site build only', () => {
  assert.match(read('scripts/site/build_dual.mjs'), /SITE_FILING: name === 'server' \? 'cn' : ''/)
  assert.match(read('docs/.vitepress/config.ts'), /__SITE_FILING__: JSON\.stringify\(process\.env\.SITE_FILING === 'cn'\)/)
  assert.match(read('docs/.vitepress/theme/components/SiteFooter.vue'), /v-if="showFiling"/)
})

test('filing numbers and links match the main domain hfthnu.com', () => {
  assert.equal(FILING.icp, '湘ICP备2026042781号-1')
  assert.equal(FILING.icpUrl, 'https://beian.miit.gov.cn/')
  const code = FILING.mps.match(/(\d{14})/)[1]
  assert.equal(FILING.mpsUrl, `https://beian.mps.gov.cn/#/query/webSearch?code=${code}`)
})
