// README 横幅、雷达快照卡、状态块和核心贡献者名片（scripts/arxiv_radar/readme_svg.mjs、update_readme.mjs、readme_contributors.mjs）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { enDay, esc, heroSvg, pauseLine, radarPipelineSvg, radarSnapshotSvg, strings, zhDay } from '../../arxiv_radar/readme_svg.mjs'
import { CONTRIBUTORS_DIR, CORE_MIN_COMMITS, contributorCardSvg, contributorsBlock, coreContributors, fetchAvatar, loadCoreContributors, writeContributorCards } from '../../arxiv_radar/readme_contributors.mjs'
import { README_LANGS, buildStatusBlock, langSwitchBlock, relLink, summaryText, updateAll, updateContributors, withContributors, writeSvgs } from '../../arxiv_radar/update_readme.mjs'

const HOLIDAY = {
  level: 'holiday',
  skipped: [
    { date: '2026-11-27', reason: 'weekend' },
    { date: '2026-11-26', reason: 'holiday', name_zh: '美国感恩节', name_en: 'US Thanksgiving' },
  ],
  next_bj: '2026-11-30T09:00+08:00',
  next_et: '2026-11-29T20:00-05:00',
  source_url: 'https://info.arxiv.org/help/availability.html',
  notice_zh: '11 月 26 日（周四）是美国感恩节，在 arXiv 官方的 2026 假期名单上，当天晚上那一期停发了。',
  link_text_zh: 'arXiv 官方的 2026 假期名单',
  notice_en: 'No announcement on 2026-11-26.',
}
const WEEKEND = { level: 'weekend', skipped: [{ date: '2026-11-20', reason: 'weekend' }], next_bj: '2026-11-23T09:00+08:00', next_et: '2026-11-22T20:00-05:00', notice_en: 'arXiv does not announce on Fridays or Saturdays.' }

function stats(schedule = null) {
  return {
    last_updated: '2026-11-28T11:42:19.660389',
    summary: { total_papers: 34461, monitored_categories: 15, latest_published_date: '2026-11-25' },
    site_summary: {
      papers: 471, core_papers: 325, since: '2022-01-01', latest: '2026-11-25',
      domains: [
        { id: 'asset-pricing', zh: '资产定价与因子', papers: 84 },
        { id: 'credit-banking', zh: '信用、银行与支付', papers: 78 },
        { id: 'x', zh: 'R&D <测试>', en: 'R&D <test>', papers: 7 },
      ],
    },
    arxiv_schedule: schedule,
  }
}

function wellFormed(svg) {
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'))
  assert.ok(svg.trimEnd().endsWith('</svg>'))
  assert.equal((svg.match(/<text /g) || []).length, (svg.match(/<\/text>/g) || []).length)
  // Every "&" starts an entity; no raw "<" inside text.
  assert.doesNotMatch(svg, /&(?!(amp|lt|gt|quot|#39);)/)
  assert.ok(svg.includes('<title id="t">') && svg.includes('<desc id="d">'))
}

test('esc and zhDay', () => {
  assert.equal(esc(`a & <b> "c" 'd'`), 'a &amp; &lt;b&gt; &quot;c&quot; &#39;d&#39;')
  assert.deepEqual(zhDay('2026-11-26'), { md: '11 月 26 日', wd: '周四' })
  assert.deepEqual(zhDay('2026-11-30T09:00+08:00'), { md: '11 月 30 日', wd: '周一' })
  assert.deepEqual(zhDay(''), { md: '', wd: '' })
})

test('hero shows the four numbers and the tagline', () => {
  const svg = heroSvg({ sitePapers: 471, reports: 946, companies: 1142, datasetPapers: 34461, latest: '2026-11-25' })
  wellFormed(svg)
  for (const s of ['>471<', '>946<', '>1,142<', '>34,461<', 'Agent 时代的金融数据基础设施', '让你和你的 Agent 都更懂金融', '论文数据截至 2026-11-25']) {
    assert.ok(svg.includes(s), s)
  }
})

test('pause line: holiday, weekend, on schedule', () => {
  assert.equal(pauseLine(HOLIDAY), 'arXiv 停发：11 月 26 日（周四）美国感恩节；周五、周六本来不发。下一期预计北京时间 11 月 30 日（周一）上午。')
  assert.equal(pauseLine(WEEKEND), 'arXiv 周五、周六不发新论文。下一期预计北京时间 11 月 23 日（周一）上午。')
  assert.equal(pauseLine(null), '')
  const deferred = { level: 'holiday', skipped: [{ date: '2026-11-18', reason: 'deferred', reason_zh: '系统维护' }], next_bj: '2026-11-20T09:00+08:00' }
  assert.match(pauseLine(deferred), /11 月 18 日（周三）临时停发（系统维护）/)
})

test('snapshot card: numbers, escaped domains, pause row only when arXiv paused', () => {
  const holiday = radarSnapshotSvg(stats(HOLIDAY))
  wellFormed(holiday)
  assert.ok(holiday.includes('>471<') && holiday.includes('资产定价与因子') && holiday.includes('R&amp;D &lt;测试&gt;'))
  assert.ok(holiday.includes('美国感恩节') && holiday.includes('height="384"'))
  const normal = radarSnapshotSvg(stats())
  wellFormed(normal)
  assert.ok(!normal.includes('停发') && normal.includes('height="330"'))
  // Before the first run with site_summary.domains, the card still renders, without bars.
  const old = stats(); delete old.site_summary.domains
  const bare = radarSnapshotSvg(old)
  wellFormed(bare)
  assert.ok(!bare.includes('按金融领域'))
})

test('pipeline diagram', () => {
  const svg = radarPipelineSvg({ categories: 15 })
  wellFormed(svg)
  assert.ok(svg.includes('15 个分类的新论文') && svg.includes('Hugging Face 数据集'))
})

const EN = README_LANGS.find((l) => l.code === 'en')

test('status block: card, Chinese summary with the arXiv link', () => {
  const block = buildStatusBlock(stats(HOLIDAY))
  assert.ok(block.startsWith('<!-- ARXIV_RADAR_STATUS:START -->') && block.endsWith('<!-- ARXIV_RADAR_STATUS:END -->'))
  assert.ok(block.includes('src="./.github/assets/radar-snapshot.svg"'))
  assert.ok(block.includes('alt="论文雷达快照：网站收录 471 篇') && block.includes('R&amp;D &lt;测试&gt;'))
  assert.ok(block.includes('[arXiv 官方的 2026 假期名单](https://info.arxiv.org/help/availability.html)上'))
  assert.ok(!block.includes('<details>'))
  assert.equal(summaryText(stats(), '2026-11-28', 'zh'), '截至 2026-11-28，网站收录 471 篇 AI × 金融论文（核心 325 篇，2022 年起），最新一篇发表于 2026-11-25。')
  assert.match(summaryText(stats(WEEKEND), '2026-11-21', 'zh'), /。arXiv 周五、周六不发新论文。下一期预计北京时间 11 月 23 日（周一）上午。$/)
})

test('English: images, status block and summary', () => {
  assert.equal(enDay('2026-11-26'), 'Thu 26 Nov')
  const hero = heroSvg({ sitePapers: 471, reports: 946, companies: 1142, datasetPapers: 34461, latest: '2026-11-25' }, 'en')
  wellFormed(hero)
  for (const s of ['AI + Finance Open Platform', '>34,461<', 'companies', 'papers through 2026-11-25']) assert.ok(hero.includes(s), s)
  assert.ok(!/[一-鿿]/.test(hero.replace(/<title[\s\S]*?<\/title>/, '')), 'no Chinese outside the title')
  assert.equal(pauseLine(HOLIDAY, 'en'), 'arXiv paused: Thu 26 Nov (US Thanksgiving), and it never announces on Fri–Sat. Next announcement: Sun 29 Nov, 20:00 US Eastern.')
  assert.equal(pauseLine(WEEKEND, 'en'), 'arXiv does not announce on Fridays or Saturdays. Next announcement: Sun 22 Nov, 20:00 US Eastern.')
  const card = radarSnapshotSvg(stats(HOLIDAY), { lang: 'en' })
  wellFormed(card)
  // Domain names: the data's `en` first, then the built-in English names.
  assert.ok(card.includes('R&amp;D &lt;test&gt;') && card.includes('Asset Pricing &amp; Factors') && card.includes('Credit &amp; Banking'))
  wellFormed(radarPipelineSvg({ categories: 15, lang: 'en' }))
  const block = buildStatusBlock(stats(HOLIDAY), EN)
  assert.ok(block.includes('src="../assets/en/radar-snapshot.svg"') && block.includes('alt="FinPaperRadar snapshot: 471'))
  assert.match(block, /As of 2026-11-28, the site lists 471 AI × finance papers \(325 core, since 2022\); the newest was published on 2026-11-25\. The open dataset holds all 34,461 papers/)
  assert.ok(block.includes('No announcement on 2026-11-26.'))
})

test('a language without its own text falls back to English', () => {
  assert.equal(strings('ja'), strings('en'))
  assert.equal(summaryText(stats(), '2026-11-28', 'ja'), summaryText(stats(), '2026-11-28', 'en'))
})

test('language switch line and relative links', () => {
  assert.equal(relLink('README.md', '.github/i18n/README.en.md'), './.github/i18n/README.en.md')
  assert.equal(relLink('.github/i18n/README.en.md', 'README.md'), '../../README.md')
  assert.equal(relLink('.github/i18n/README.en.md', '.github/assets/en/hero.svg'), '../assets/en/hero.svg')
  const langs = [...README_LANGS, { code: 'ja', label: '日本語', file: '.github/i18n/README.ja.md', assets: '.github/assets/ja' }]
  assert.equal(langSwitchBlock(langs[0], langs).split('\n')[1], '<p align="center"><strong>简体中文</strong> · <a href="./.github/i18n/README.en.md">English</a> · <a href="./.github/i18n/README.ja.md">日本語</a></p>')
  assert.equal(langSwitchBlock(langs[2], langs).split('\n')[1], '<p align="center"><a href="../../README.md">简体中文</a> · <a href="./README.en.md">English</a> · <strong>日本語</strong></p>')
})

test('updateAll fills every README and writes each language\'s images', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'readme-all-'))
  const empty = '<!-- LANG_SWITCH:START -->\n<!-- LANG_SWITCH:END -->\n\nintro\n\n<!-- ARXIV_RADAR_STATUS:START -->\n<!-- ARXIV_RADAR_STATUS:END -->\n'
  try {
    for (const l of README_LANGS) {
      mkdirSync(join(dir, l.file, '..'), { recursive: true })
      writeFileSync(join(dir, l.file), empty)
    }
    const { files, facts } = await updateAll(stats(HOLIDAY), { baseDir: dir })
    assert.deepEqual(files, README_LANGS.map((l) => l.file))
    assert.ok(facts.companies >= 1000 && facts.reports >= 900)
    for (const l of README_LANGS) {
      const text = readFileSync(join(dir, l.file), 'utf8')
      assert.ok(text.includes(`<strong>${l.label}</strong>`) && text.includes('radar-snapshot.svg'))
      for (const f of ['hero.svg', 'radar-snapshot.svg', 'radar-pipeline.svg']) wellFormed(readFileSync(join(dir, l.assets, f), 'utf8'))
    }
    writeFileSync(join(dir, README_LANGS[1].file), 'no markers')
    await assert.rejects(updateAll(stats(), { baseDir: dir }), /README\.en\.md: README status block markers not found/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------- core contributors

const PNG = { mime: 'image/png', base64: 'iVBORw0KGgo=' }
const ROWS = [
  { login: 'github-actions[bot]', type: 'Bot', contributions: 193, avatar_url: 'https://avatars.githubusercontent.com/in/15368?v=4' },
  { login: 'four', type: 'User', contributions: 4, avatar_url: 'https://avatars.githubusercontent.com/u/4?v=4' },
  { login: 'zed', type: 'User', contributions: 5, avatar_url: 'https://avatars.githubusercontent.com/u/5?v=4' },
  { login: 'Amy-01', type: 'User', contributions: 5, avatar_url: 'https://avatars.githubusercontent.com/u/6?v=4' },
  { login: 'owner', type: 'User', contributions: 281, avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
  { login: 'bad/../name', type: 'User', contributions: 50, avatar_url: '' },
  { login: 'renovate[bot]', type: 'User', contributions: 50, avatar_url: '' },
  null,
]
const CONTRIB_MARKERS = '<!-- CORE_CONTRIBUTORS:START -->\n<!-- CORE_CONTRIBUTORS:END -->'

// A stand-in for fetch: the contributors list, then one small PNG per avatar.
function fakeFetch(rows, { status = 200, avatarStatus = 200 } = {}) {
  const calls = []
  const impl = async (url, init = {}) => {
    calls.push({ url, init })
    if (url.startsWith('https://api.github.com/')) return { ok: status === 200, status, json: async () => rows }
    return { ok: avatarStatus === 200, status: avatarStatus, headers: { get: () => 'image/png' }, arrayBuffer: async () => Buffer.from(PNG.base64, 'base64') }
  }
  return { impl, calls }
}

test('core contributors: people with 5 or more commits, most first, bots and odd logins left out', () => {
  assert.equal(CORE_MIN_COMMITS, 5)
  assert.deepEqual(coreContributors(ROWS).map((c) => [c.login, c.contributions]), [['owner', 281], ['Amy-01', 5], ['zed', 5]])
  assert.deepEqual(coreContributors(ROWS, 6).map((c) => c.login), ['owner'])
  assert.deepEqual(coreContributors(ROWS, 4).map((c) => c.login), ['owner', 'Amy-01', 'zed', 'four'])
  assert.deepEqual(coreContributors(null), [])
})

test('contributor card: avatar drawn into the image with small rounded corners; long logins stay inside', () => {
  const svg = contributorCardSvg({ login: 'Amy-01', avatar: PNG })
  // The image is the 220 x 76 card plus 8px of transparent room on the right and below.
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="228" height="84" viewBox="0 0 228 84"') && svg.trimEnd().endsWith('</svg>'))
  for (const s of ['<title id="t">Amy-01</title>', `href="data:image/png;base64,${PNG.base64}"`, 'clip-path="url(#a)"', 'rx="6"', '<rect width="220" height="76" rx="8" fill="#0d2a1c"/>', '>Amy-01</text>']) {
    assert.ok(svg.includes(s), s)
  }
  // Nothing is loaded from outside the file.
  assert.doesNotMatch(svg, /href="https?:/)
  assert.doesNotMatch(svg, /textLength/)

  const long = contributorCardSvg({ login: 'a'.repeat(39), avatar: PNG })
  assert.match(long, /font-size="10" font-weight="500" textLength="\d+" lengthAdjust="spacingAndGlyphs"/)

  // No avatar: the first letter on a tile.
  const bare = contributorCardSvg({ login: 'zed' })
  assert.ok(!bare.includes('<image') && bare.includes('>Z</text>'))
})

test('contributors block: one linked card per person, paths as seen from each README', () => {
  const list = coreContributors(ROWS)
  const zh = contributorsBlock(list, { lang: 'zh', imgDir: relLink('README.md', CONTRIBUTORS_DIR) }).split('\n')
  assert.deepEqual(zh.slice(0, 6), ['<!-- CORE_CONTRIBUTORS:START -->', '### 核心贡献者', '', '在主分支提交 5 次及以上的贡献者，每天自动更新。', '', '<p>'])
  assert.equal(zh[6], '  <a href="https://github.com/owner"><img src="./.github/assets/contributors/owner.svg" width="228" height="84" alt="owner"></a>')
  assert.equal(zh.length, 6 + 3 + 2)
  assert.deepEqual(zh.slice(-2), ['</p>', '<!-- CORE_CONTRIBUTORS:END -->'])

  const en = contributorsBlock(list, { lang: 'en', imgDir: relLink('.github/i18n/README.en.md', CONTRIBUTORS_DIR) })
  assert.ok(en.includes('### Core contributors\n\nContributors with 5 or more commits on the main branch. Updated daily.'))
  assert.ok(en.includes('<img src="../assets/contributors/Amy-01.svg" width="228" height="84" alt="Amy-01">'))
  // A language without its own text uses English; the sentence follows the threshold it is given.
  assert.ok(contributorsBlock(list, { lang: 'ja', imgDir: 'x', min: 8 }).includes('with 8 or more commits'))
  // Nobody on the list: an empty block, no heading.
  assert.equal(contributorsBlock([], { lang: 'zh', imgDir: 'x' }), CONTRIB_MARKERS)
})

test('loadCoreContributors: sends the token, asks for 104px avatars, and gives null when GitHub says no', async () => {
  const ok = fakeFetch(ROWS)
  const list = await loadCoreContributors({ repo: 'o/r', token: 'T', fetchImpl: ok.impl })
  assert.deepEqual(list.map((c) => [c.login, c.avatar]), [['owner', PNG], ['Amy-01', PNG], ['zed', PNG]])
  assert.equal(ok.calls[0].url, 'https://api.github.com/repos/o/r/contributors?per_page=100&page=1')
  assert.equal(ok.calls[0].init.headers.Authorization, 'Bearer T')
  assert.equal(ok.calls[1].url, 'https://avatars.githubusercontent.com/u/1?v=4&s=104')
  assert.equal(ok.calls[1].init.headers.Authorization, undefined)

  // No token: no Authorization header at all.
  const anon = fakeFetch(ROWS)
  await loadCoreContributors({ repo: 'o/r', fetchImpl: anon.impl })
  assert.ok(!('Authorization' in anon.calls[0].init.headers))

  const warnings = []
  assert.equal(await loadCoreContributors({ repo: 'o/r', fetchImpl: fakeFetch(ROWS, { status: 403 }).impl, log: (m) => warnings.push(m) }), null)
  assert.deepEqual(warnings, ['Core contributors not refreshed: GitHub contributors: HTTP 403'])

  // One avatar missing does not drop the person.
  const noPic = await loadCoreContributors({ repo: 'o/r', fetchImpl: fakeFetch(ROWS, { avatarStatus: 404 }).impl })
  assert.deepEqual(noPic.map((c) => c.avatar), [null, null, null])
  // Avatars come from GitHub's avatar host only.
  assert.equal(await fetchAvatar('https://example.com/a.png', { fetchImpl: ok.impl }), null)
  assert.equal(await fetchAvatar('not a url', { fetchImpl: ok.impl }), null)
})

test('contributor cards on disk: written per person, removed when someone leaves the list, kept when an avatar fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'readme-cards-'))
  try {
    await writeContributorCards([{ login: 'owner', avatar: PNG }, { login: 'zed', avatar: PNG }], dir)
    assert.deepEqual(readdirSync(dir).sort(), ['owner.svg', 'zed.svg'])
    const before = readFileSync(join(dir, 'owner.svg'), 'utf8')
    writeFileSync(join(dir, 'notes.txt'), 'kept')
    // zed leaves; owner's avatar fails this time, so the old card stays; a newcomer without an avatar gets the letter tile.
    await writeContributorCards([{ login: 'owner', avatar: null }, { login: 'new-one', avatar: null }], dir)
    assert.deepEqual(readdirSync(dir).sort(), ['new-one.svg', 'notes.txt', 'owner.svg'])
    assert.equal(readFileSync(join(dir, 'owner.svg'), 'utf8'), before)
    assert.ok(readFileSync(join(dir, 'new-one.svg'), 'utf8').includes('>N</text>'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('README update with contributors: block and cards refreshed; left alone without a list or without markers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'readme-contrib-'))
  const body = `<!-- LANG_SWITCH:START -->\n<!-- LANG_SWITCH:END -->\n\n<!-- ARXIV_RADAR_STATUS:START -->\n<!-- ARXIV_RADAR_STATUS:END -->\n\n## 参与贡献\n\n${CONTRIB_MARKERS}\n\n## Star History\n`
  const list = [{ login: 'owner', contributions: 281, avatar: PNG }, { login: 'zed', contributions: 5, avatar: PNG }]
  const [zh, en] = README_LANGS
  const read = (l) => readFileSync(join(dir, l.file), 'utf8')
  try {
    for (const l of README_LANGS) {
      mkdirSync(join(dir, l.file, '..'), { recursive: true })
      writeFileSync(join(dir, l.file), body)
    }
    // No list (GitHub did not answer): the block and the folder stay as they are.
    await updateAll(stats(), { baseDir: dir })
    assert.ok(read(zh).includes(CONTRIB_MARKERS) && !existsSync(join(dir, CONTRIBUTORS_DIR)))
    assert.deepEqual(await updateContributors(null, { baseDir: dir }), [])

    await updateAll(stats(), { baseDir: dir, contributors: list })
    assert.ok(read(zh).includes('### 核心贡献者') && read(zh).includes('src="./.github/assets/contributors/zed.svg"'))
    assert.ok(read(en).includes('### Core contributors') && read(en).includes('src="../assets/contributors/zed.svg"'))
    assert.ok(read(zh).indexOf('## 参与贡献') < read(zh).indexOf('### 核心贡献者') && read(zh).indexOf('### 核心贡献者') < read(zh).indexOf('## Star History'))
    assert.deepEqual(readdirSync(join(dir, CONTRIBUTORS_DIR)).sort(), ['owner.svg', 'zed.svg'])

    // A later run without a list keeps what is there.
    const kept = read(zh)
    await updateAll(stats(), { baseDir: dir })
    assert.equal(read(zh), kept)

    // Contributors only: zed leaves; both READMEs rewritten, zed's card removed, running again changes nothing.
    assert.deepEqual(await updateContributors(list.slice(0, 1), { baseDir: dir }), [zh.file, en.file])
    assert.ok(!read(zh).includes('zed.svg') && !read(en).includes('zed.svg'))
    assert.deepEqual(readdirSync(join(dir, CONTRIBUTORS_DIR)), ['owner.svg'])
    assert.deepEqual(await updateContributors(list.slice(0, 1), { baseDir: dir }), [])

    // A README without the markers is left as it is.
    assert.equal(withContributors('no markers', list, zh), 'no markers')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('both READMEs carry the core contributors markers inside the contributing section', () => {
  for (const l of README_LANGS) {
    const text = readFileSync(new URL(`../../../${l.file}`, import.meta.url), 'utf8')
    const at = text.indexOf('<!-- CORE_CONTRIBUTORS:START -->')
    assert.ok(at > text.indexOf('<a id="contributing"></a>') && at < text.indexOf('## Star History'), l.file)
    assert.ok(text.includes('<!-- CORE_CONTRIBUTORS:END -->'), l.file)
  }
})
