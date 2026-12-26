import test from 'node:test'
import assert from 'node:assert/strict'
import { breadcrumbOf } from '../breadcrumbs.mjs'
import { llmsText } from '../seo.mjs'
import SITE_TEXT from '../../../docs/.vitepress/theme/i18n/messages/site.mjs'
import HOME_TEXT from '../../../docs/.vitepress/theme/i18n/messages/home.mjs'
import RESOURCES_TEXT from '../../../docs/.vitepress/theme/i18n/messages/resources.mjs'

const crumbs = (inside, code) => breadcrumbOf(inside, code, 'This page').map((c) => `${c.name} ${c.path}`)

test('breadcrumbs follow the header: home › section › section page › page', () => {
  assert.deepEqual(crumbs('arxiv/paper/2611.17072/', 'en'), [
    'AI + Finance & Quant Research Resources /en/', 'Research /en/research/', 'FinPaperRadar /en/arxiv/', 'This page /en/arxiv/paper/2611.17072/'])
  assert.deepEqual(crumbs('library/paper/jf-x-1a2b3c/', 'zh'), [
    'AI+金融与量化研究资源站 /', '研究 /research/', '金融经济期刊与工作论文 /library/papers', 'This page /library/paper/jf-x-1a2b3c/'])
  // A top-conference paper page belongs to the conference papers.
  assert.deepEqual(crumbs('paper/acl-2025-x/', 'en'), [
    'AI + Finance & Quant Research Resources /en/', 'Research /en/research/', 'Conference papers /en/library/conferences', 'This page /en/paper/acl-2025-x/'])
  assert.deepEqual(crumbs('industry/companies/', 'en'), [
    'AI + Finance & Quant Research Resources /en/', 'Capital & Industry /en/capital/', 'Industry topics /en/industry/', 'This page /en/industry/companies/'])
  assert.deepEqual(crumbs('resources/method-framework', 'zh'), [
    'AI+金融与量化研究资源站 /', '开源与数据 /open/', '教程与方法笔记 /tutorials/', 'This page /resources/method-framework'])
})

test('section pages and overviews stop at themselves; pages outside the sections get home › page', () => {
  assert.deepEqual(crumbs('research/', 'en'), ['AI + Finance & Quant Research Resources /en/', 'Research /en/research/'])
  assert.deepEqual(crumbs('library/papers', 'en'), ['AI + Finance & Quant Research Resources /en/', 'Research /en/research/', 'Finance & economics journals /en/library/papers'])
  // The capital section opens on deals & funding: no second crumb to the same page.
  assert.deepEqual(crumbs('capital/', 'zh'), ['AI+金融与量化研究资源站 /', '资本与产业 /capital/'])
  assert.deepEqual(crumbs('about', 'en'), ['AI + Finance & Quant Research Resources /en/', 'This page /en/about'])
  assert.deepEqual(breadcrumbOf('', 'en', 'Home'), [])
  // The English news page is noindex, so it is no crumb: English events go home › page; Chinese keep the section.
  assert.deepEqual(crumbs('events/', 'en'), ['AI + Finance & Quant Research Resources /en/', 'This page /en/events/'])
  assert.deepEqual(crumbs('events/', 'zh'), ['AI+金融与量化研究资源站 /', '资讯 /news/', '会议征稿与竞赛 /events/'])
})

test('every crumb name comes from the header text, in both languages', () => {
  for (const code of ['zh', 'en']) {
    for (const inside of ['arxiv/', 'library/', 'library/overseas', 'regulation/', 'library/opensource', 'agent/', 'atlas/']) {
      for (const c of breadcrumbOf(inside, code, 'x').slice(0, -1)) assert.ok(c.name && Object.values(SITE_TEXT[code]).includes(c.name), `${code} ${inside}: ${c.name}`)
    }
  }
})

test('llms.txt is grouped by the header sections and lists the overview pages', () => {
  const llms = llmsText('https://quant.hfthnu.com', { lectures: [{ title: '实战一', titleEn: 'Lecture 1' }, { title: '实战二', titleEn: 'Lecture 2' }] })
  for (const h of ['### 研究', '### 资本与产业', '### 资讯', '### 全景图', '### 开源与数据', '### Agent 接入', '### Research', '### Capital & Industry', '### News', '### Atlas', '### Open Source & Data', '### Agents']) {
    assert.ok(llms.includes(`\n${h}\n`), h)
  }
  for (const path of ['research/', 'open/', 'library/papers', 'library/conferences', 'library/overseas', 'en/research/', 'en/open/', 'en/library/papers']) {
    assert.ok(llms.includes(`(https://quant.hfthnu.com/${path}): `), path)
  }
  assert.ok(llms.indexOf('### 研究') < llms.indexOf('### 资本与产业') && llms.indexOf('### 开源与数据') < llms.indexOf('### Agent 接入'))
  assert.match(llms, /2 篇和 AI 一起做的 A 股量化实战讲义：实战一；实战二/)
  assert.match(llms, /2 hands-on China A-share lectures in Chinese, done with AI: Lecture 1; Lecture 2/)
  assert.match(llms, /\/library\/paper\/<slug>\/.*\/paper\/<slug>\/.*\/library\/author\/<id>\//)
  assert.doesNotMatch(llms, /still in Chinese|reports from Chinese brokers/)
})

test('English text calls the reports sell-side research, keeping "broker" for the firms', () => {
  assert.equal(SITE_TEXT.en.secReports, 'Sell-side research reports')
  assert.equal(HOME_TEXT.en.libReports, 'Sell-side research reports')
  assert.equal(RESOURCES_TEXT.en.typeReports, 'Sell-side research reports')
  assert.equal(RESOURCES_TEXT.en.rcBroker, 'Broker')
})
