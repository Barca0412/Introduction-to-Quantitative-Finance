// README 里的「核心贡献者」：在主分支提交满 CORE_MIN_COMMITS 次的人，每人一张名片图。
// GitHub 页面右侧的 Contributors 是它自己算的，提交 1 次就上榜，没法设门槛；这一节是我们自己的名单。
// 名单取自 GitHub 的贡献者统计接口：它已经把同一个人的几个提交邮箱合并到一个账号下，
// 本地用 git 记录数的话，同一个人会被拆成几个名字。机器人账号不算。
// 名片和 README 其他配图一套配色（readme_svg.mjs）。头像直接画进图里：SVG 作为 <img> 显示时
// 加载不了外部图片，README 也不能写样式，圆角头像只能这样做。图里没有中文，各语言 README 共用。
import fs from 'node:fs/promises'
import path from 'node:path'

import { C, FONT, esc } from './readme_svg.mjs'

export const CORE_MIN_COMMITS = 5
// Relative to the repository root; shared by every README language.
export const CONTRIBUTORS_DIR = '.github/assets/contributors'
export const CONTRIBUTORS = ['<!-- CORE_CONTRIBUTORS:START -->', '<!-- CORE_CONTRIBUTORS:END -->']
export const DEFAULT_REPO = 'Barca0412/Introduction-to-Quantitative-Finance'

const CARD_W = 220
const CARD_H = 76
// A README cannot carry styles, so the space between cards is part of each image: a transparent strip
// on the right and below. Cards then keep their distance side by side and when they wrap on a phone.
const GAP = 8
const IMG_W = CARD_W + GAP
const IMG_H = CARD_H + GAP
const AVATAR = 52
const AVATAR_HOST = 'avatars.githubusercontent.com'
const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const AVATAR_MAX_BYTES = 200 * 1024
// GitHub logins: letters, digits and hyphens, at most 39 characters. Anything else never reaches a file name or a link.
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/

const TEXT = {
  zh: { title: '核心贡献者', note: (n) => `在主分支提交 ${n} 次及以上的贡献者，每天自动更新。` },
  en: { title: 'Core contributors', note: (n) => `Contributors with ${n} or more commits on the main branch. Updated daily.` },
}

/** People (not bots) with at least `min` commits, most commits first; ties by login. */
export function coreContributors(rows, min = CORE_MIN_COMMITS) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r && r.type === 'User' && LOGIN.test(String(r.login ?? '')) && Number(r.contributions) >= min)
    .map((r) => ({ login: String(r.login), contributions: Number(r.contributions), avatar_url: String(r.avatar_url ?? '') }))
    .sort((a, b) => b.contributions - a.contributions || a.login.localeCompare(b.login, 'en'))
}

/** Every row of GitHub's contributor list for `repo` ("owner/name"). Throws when GitHub does not answer 200. */
export async function fetchContributorRows({ repo = DEFAULT_REPO, token = '', fetchImpl = fetch, maxPages = 10 } = {}) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'iqf-readme-contributors', 'X-GitHub-Api-Version': '2022-11-28' }
  if (token) headers.Authorization = `Bearer ${token}`
  const rows = []
  for (let page = 1; page <= maxPages; page += 1) {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/contributors?per_page=100&page=${page}`, { headers })
    if (!res.ok) throw new Error(`GitHub contributors: HTTP ${res.status}`)
    const batch = await res.json()
    if (!Array.isArray(batch)) throw new Error('GitHub contributors: unexpected answer')
    rows.push(...batch)
    if (batch.length < 100) break
  }
  return rows
}

/** One avatar as { mime, base64 } at twice the drawn size; null when it cannot be had. */
export async function fetchAvatar(avatarUrl, { fetchImpl = fetch } = {}) {
  try {
    const url = new URL(avatarUrl)
    if (url.protocol !== 'https:' || url.hostname !== AVATAR_HOST) return null
    url.searchParams.set('s', String(AVATAR * 2))
    const res = await fetchImpl(url.href, { headers: { 'User-Agent': 'iqf-readme-contributors' } })
    if (!res.ok) return null
    const mime = String(res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (!AVATAR_TYPES.includes(mime)) return null
    const bytes = Buffer.from(await res.arrayBuffer())
    if (!bytes.length || bytes.length > AVATAR_MAX_BYTES) return null
    return { mime, base64: bytes.toString('base64') }
  } catch {
    return null
  }
}

/**
 * The core contributors with their avatars, ready for the cards; null when the list cannot be had
 * (rate limit, no network), so the caller leaves the README as it is.
 */
export async function loadCoreContributors({ repo, token, fetchImpl = fetch, min = CORE_MIN_COMMITS, log = console.warn } = {}) {
  try {
    const list = coreContributors(await fetchContributorRows({ repo, token, fetchImpl }), min)
    return await Promise.all(list.map(async (c) => ({ ...c, avatar: await fetchAvatar(c.avatar_url, { fetchImpl }) })))
  } catch (error) {
    log(`Core contributors not refreshed: ${error.message}`)
    return null
  }
}

/** One person's card: the avatar with small rounded corners, then the login. */
export function contributorCardSvg({ login, avatar = null }) {
  const pad = (CARD_H - AVATAR) / 2
  const textX = pad + AVATAR + 14
  const room = CARD_W - textX - 14
  // Jost is not available inside an <img>; system fonts run about 0.6em per character.
  const natural = 16
  const size = Math.max(10, Math.min(natural, Math.floor(room / (login.length * 0.6))))
  const squeeze = login.length * size * 0.6 > room ? ` textLength="${room}" lengthAdjust="spacingAndGlyphs"` : ''
  const picture = avatar
    ? `<image x="${pad}" y="${pad}" width="${AVATAR}" height="${AVATAR}" preserveAspectRatio="xMidYMid slice" clip-path="url(#a)" href="data:${avatar.mime};base64,${avatar.base64}"/>`
    : `<text x="${pad + AVATAR / 2}" y="${pad + AVATAR / 2 + 7}" fill="${C.muted}" font-family="${FONT}" font-size="20" font-weight="500" text-anchor="middle">${esc(login[0].toUpperCase())}</text>`
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${IMG_W}" height="${IMG_H}" viewBox="0 0 ${IMG_W} ${IMG_H}" role="img" aria-labelledby="t">`,
    `<title id="t">${esc(login)}</title>`,
    `<defs><clipPath id="a"><rect x="${pad}" y="${pad}" width="${AVATAR}" height="${AVATAR}" rx="6"/></clipPath></defs>`,
    `<rect width="${CARD_W}" height="${CARD_H}" rx="8" fill="${C.bg}"/>`,
    `<rect x="${pad}" y="${pad}" width="${AVATAR}" height="${AVATAR}" rx="6" fill="${C.track}"/>`,
    picture,
    `<text x="${textX}" y="${CARD_H / 2 + Math.round(size * 0.35)}" fill="${C.fg}" font-family="${FONT}" font-size="${size}" font-weight="500"${squeeze}>${esc(login)}</text>`,
    '</svg>',
    '',
  ].join('\n')
}

/**
 * The README block: heading, one sentence on the rule, then a row of cards, each linking to that person.
 * `imgDir` is CONTRIBUTORS_DIR as seen from that README. With nobody on the list the block is empty.
 */
export function contributorsBlock(list, { lang = 'zh', imgDir, min = CORE_MIN_COMMITS } = {}) {
  if (!list?.length) return CONTRIBUTORS.join('\n')
  const t = TEXT[lang] || TEXT.en
  const cards = list.map((c) => `  <a href="https://github.com/${c.login}"><img src="${imgDir}/${c.login}.svg" width="${IMG_W}" height="${IMG_H}" alt="${esc(c.login)}"></a>`)
  return [CONTRIBUTORS[0], `### ${t.title}`, '', t.note(min), '', '<p>', ...cards, '</p>', CONTRIBUTORS[1]].join('\n')
}

/**
 * Write one card per person into `dir` and remove the cards of people no longer on the list.
 * A person whose avatar could not be fetched keeps the card they already have.
 */
export async function writeContributorCards(list, dir) {
  await fs.mkdir(dir, { recursive: true })
  const keep = new Set(list.map((c) => `${c.login}.svg`))
  for (const c of list) {
    const file = path.join(dir, `${c.login}.svg`)
    if (!c.avatar && (await fs.stat(file).catch(() => null))) continue
    await fs.writeFile(file, contributorCardSvg(c))
  }
  for (const name of await fs.readdir(dir)) {
    if (name.endsWith('.svg') && !keep.has(name)) await fs.rm(path.join(dir, name))
  }
}
