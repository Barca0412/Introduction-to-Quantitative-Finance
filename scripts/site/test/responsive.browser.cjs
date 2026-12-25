// Optional browser smoke test. Build with SITE_BASE=/, run scripts/site/preview_check.py,
// then run this file with Node and an installed Playwright (BROWSER=webkit or chromium).
const assert = require('node:assert/strict')
const playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'http://127.0.0.1:4193'

async function testPage(browser, options) {
  const page = await browser.newPage({ reducedMotion: 'reduce', ...options })
  page.setDefaultTimeout(8000)
  await page.route('**/*', route => {
    const request = route.request()
    return request.method() === 'GET' && new URL(request.url()).origin === origin
      ? route.continue() : route.abort()
  })
  await page.addInitScript(() => localStorage.setItem('iqf-subscribe-done', 'subscribed'))
  return page
}

async function checkFlow(browser) {
  const page = await testPage(browser, { viewport: { width: 1280, height: 800 } })
  await page.goto(origin + '/atlas/')
  const node = page.locator('.flow .node[aria-label^="FinMem"]')
  const card = page.locator('.atlas-card')
  await node.hover()
  assert.equal(await card.locator('h3').textContent(), 'FinMem')
  // Move to the empty left margin at the same height, still inside the SVG.
  const { x, y } = await node.evaluate(el => ({
    x: el.ownerSVGElement.getBoundingClientRect().left + 4,
    y: el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2,
  }))
  await page.mouse.move(x, y)
  await card.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.flow .on, .flow .dim').count(), 0)

  await node.focus()
  await card.waitFor()
  await node.blur()
  await card.waitFor({ state: 'detached' })
  await node.click()
  await page.mouse.move(x, y)
  await page.locator('.atlas-card.pinned .ac-links a').first().click({ trial: true })
  await page.locator('.ac-close').click()
  await card.waitFor({ state: 'detached' })
  await page.close()
}

async function check(browser) {
  const page = await testPage(browser, { isMobile: true, hasTouch: true })
  const resize = async (width, height) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
  const load = async path => {
    const response = await page.goto(origin + path)
    assert.equal(response.status(), 200, path)
    await page.evaluate(() => document.fonts.ready)
  }
  const tap = selector => page.locator(selector).tap()
  await resize(951, 585)
  await load('/')
  // Wider than 760px the sections stay in the header (2026-12-22): no menu button.
  await page.locator('.site-links').waitFor()
  assert.equal(await page.locator('.site-menu').count(), 0)
  await resize(382, 580)
  await page.locator('.site-links').waitFor({ state: 'hidden' })
  await resize(594, 368)
  await tap('.tab-bar button')
  await page.locator('.tab-sheet a').first().tap({ trial: true })
  await page.locator('.tab-sheet .sub').tap({ trial: true })
  await tap('.tab-dismiss')
  await tap('.tab-bar button')
  await resize(844, 390)
  await page.locator('.site-links .nav-item > a').last().tap({ trial: true })
  await resize(594, 368)
  assert.equal(await page.locator('.tab-sheet').isVisible(), false)
  await load('/atlas/')
  await page.locator('g.node[aria-label*="Lessmann"]').first().tap()
  await page.locator('.ac-body').evaluate(e => { e.scrollTop = e.scrollHeight })
  await tap('.ac-close')
  await page.locator('.atlas-card.pinned').waitFor({ state: 'detached' })

  for (const path of ['/en/library/', '/en/news/', '/en/arxiv/', '/en/arxiv/papers',
    '/tutorials/02-size-value-effects/', '/library/conferences']) {
    await load(path)
    if (path.includes('arxiv')) await page.locator('.radar-fresh').waitFor({ state: 'attached' })
    for (const width of [320, 344, 360, 382, 461, 861, 951, 1440]) {
      await resize(width, 740)
      const failures = await page.evaluate(() => {
        const root = document.documentElement
        const issues = root.scrollWidth > root.clientWidth ? ['document'] : []
        for (const el of document.querySelectorAll('.rc-acts, .formula-fit mjx-container, .nw-panel, .radar-tabs')) {
          if (el.matches('.radar-tabs') && getComputedStyle(el).overflowX === 'auto') continue
          if (el.scrollWidth > el.clientWidth + 1) issues.push(el.className)
        }
        const labels = [...document.querySelectorAll('.cd-cols .cd-col-v')].map(el => el.getBoundingClientRect())
        labels.slice(1).forEach((r, i) => {
          if (r.top < labels[i].bottom && r.left < labels[i].right) issues.push('chart labels')
        })
        return issues
      })
      assert.deepEqual(failures, [], path + ' at ' + width)
    }
  }
}

async function run() {
  const browser = await playwright[process.env.BROWSER || 'chromium'].launch({
    executablePath: process.env.BROWSER_EXECUTABLE,
  })
  try {
    await checkFlow(browser)
    await check(browser)
  } finally { await browser.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
