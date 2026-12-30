<script setup>
// One journal paper on its own page (/library/paper/<slug>/, /en/library/paper/<slug>/): a paper
// of 研报库 → 学术论文 → 顶刊新论文. Everything comes from the route params written at build time
// (scripts/site/journal_pages.mjs), so the page is complete without JavaScript. It shows the
// title, the authors, our own summary, the abstract as the journal published it (with a Chinese
// translation for overseas papers) and the tags, and for a paper whose data was read from its
// full text the question and object, the theory and hypotheses, the methods, the sample, the
// variables and the sources; never the full text.
// Layout and styles are those of the research map's paper page (papers/paperPage.css).
import { computed, h, onBeforeUnmount, onMounted, ref } from 'vue'
import 'katex/dist/katex.min.css'
import { useData, withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { orgLabel } from '../../orgNames.mjs'
import BackLink from '../BackLink.vue'
import { journalSitePath } from './journalPaper.mjs'
import { unpackTags } from './mathTags.mjs'
import { authorSitePath } from './journalAuthor.mjs'
import { auth, openLogin, signedIn } from '../../auth.js'
import LoginCover from '../auth/LoginCover.vue'
import ReadAccess from '../auth/ReadAccess.vue'
import SaveReading from '../auth/SaveReading.vue'

const { params } = useData()
const { t, link, code, fmt, isZh } = useI18n()
const paper = computed(() => params.value?.journalPaper || null)
const date = computed(() => {
  const d = paper.value?.date || ''
  if (!d) return ''
  if (d.length === 7) return fmt.month(d)
  return isZh.value ? `${d.slice(0, 4)} 年 ${Number(d.slice(5, 7))} 月 ${Number(d.slice(8, 10))} 日` : fmt.date(d)
})
const list = computed(() => link('/library/papers'))
// An author with a page of their own (at least three papers in the Chinese journals): the name links to it.
const authorHref = (index) => { const id = paper.value?.authorPages?.[index]; return id ? withBase(authorSitePath(id, code.value)) : '' }
const zhText = (text) => /[㐀-鿿]/.test(text)
const sep = computed(() => (isZh.value ? '、' : ', '))
const colon = computed(() => (isZh.value ? '：' : ': '))
const full = computed(() => paper.value?.data || null)
const abstract = computed(() => paper.value?.abstract || null)
const recog = computed(() => paper.value?.recognition || null)
const placesOpen = ref(false)
const study = computed(() => paper.value?.study || null)
const files = computed(() => paper.value?.files || null)
const filesTitle = computed(() => t({ code: 'resources.jpFiles', appendix: 'resources.jpFilesAppendix', files: 'resources.jpFilesOther' }[files.value?.heading || 'files']))
// What a file is, in one line: format, size and, for an archive, how many files and whether data and code are among them.
const fileLine = (file) => [file.ext, file.size, file.entries && file.ext !== 'PDF' ? t(file.entries === 1 ? 'resources.jpFileEntry' : 'resources.jpFileEntries', { n: file.entries }) : ''].filter(Boolean).join(isZh.value ? '，' : ', ')
  + (file.has.length ? t('resources.jpFileWith', { list: file.has.map((x) => t(`resources.jpFileHas_${x}`)).join(isZh.value ? '和' : ' and ') }) : '')
// A link that does not lead to the paper's own page says so.
const PLACES = { issue: 'resources.jpOpenIssue', home: 'resources.jpOpenHome' }
// What stands over each part of the abstract: nothing over an abstract shown alone in its own language.
const partLabel = (part) => (abstract.value.length > 1 || part.kind !== 'original' || part.lang !== code.value
  ? t(part.kind === 'translation' ? 'resources.jpAbstractZh' : part.kind === 'journal' ? 'resources.jpAbstractJournal' : part.lang === 'zh' ? 'resources.jpAbstractCn' : 'resources.jpAbstractEn')
  : '')
const coined = computed(() => Boolean(full.value && [...full.value.groups.flatMap((g) => g.items), ...full.value.controls].some((v) => v.coined)))
// The two groups every reader looks for first are open; the long ones open on a click.
const OPEN = ['dependent', 'explanatory']

// A text of paragraphs and equations, typeset at build time (journalPaper.mjs, richBlocks).
const Rich = (props) => props.blocks.map((block) => h(block.math ? 'div' : 'p', { class: block.math ? 'pp-math' : 'pp-par', innerHTML: unpackTags(block.math || block.html) }))
Rich.props = ['blocks']
// A sentence, with its symbols typeset when it has any (journalPaper.mjs, lineOf).
const Line = (props) => (props.text?.html ? h('span', { innerHTML: unpackTags(props.text.html) }) : props.text)
Line.props = ['text']

// The page's own contents, beside the text on a wide screen: every section, and under the one being
// read its parts. Sections already passed are filled in, so the column also shows how far down the
// page the reader is. Shown for a long page only (a paper read in full).
const toc = computed(() => {
  const p = paper.value
  if (!p) return []
  const items = [{ id: 'pp-summary-h', label: t('resources.jpSummary') }]
  if (abstract.value) items.push({ id: 'pp-abstract-h', label: t('resources.jpAbstract') })
  if (signedIn.value && files.value) items.push({ id: 'pp-files-h', label: filesTitle.value })
  items.push({ id: 'pp-class-h', label: p.tagged ? t('resources.jpAngle') : t('resources.jpInfo') })
  if (recog.value) items.push({ id: 'pp-recog-h', label: t('resources.jpRecog') })
  const s = study.value
  if (s) {
    items.push({ id: 'pp-study-h', label: t('resources.jpStudy') })
    const theory = [
      s.theories.length && { id: 'pp-theories', label: t('resources.jpTheories') },
      s.model.length && { id: 'pp-model', label: t('resources.jpModel') },
      s.hypotheses.length && { id: 'pp-hypotheses', label: t('resources.jpHypotheses') },
      s.contributions.length && { id: 'pp-contributions', label: t('resources.jpContributions') },
    ].filter(Boolean)
    if (theory.length) items.push({ id: 'pp-theory-h', label: t('resources.jpTheory'), children: theory })
    items.push({ id: 'pp-methods-h', label: t('resources.jpMethods'), children: s.steps.map((g) => ({ id: `pp-step-${g.step}`, label: t(`resources.jpStep_${g.step}`) })) })
  }
  const d = full.value
  if (d) {
    items.push({ id: 'pp-data-h', label: t('resources.jpData'), children: [
      { id: 'pp-data-sample', label: t('resources.jpSample') },
      ...d.groups.map((g) => ({ id: `pp-role-${g.role}`, label: t(`resources.jpRole_${g.role}`) })),
      ...(d.controls.length ? [{ id: 'pp-controls', label: t('resources.jpControls') }] : []),
    ] })
  }
  if (p.related.length) items.push({ id: 'pp-similar-h', label: t('resources.jpRelated') })
  return items
})
// 登录墙样稿：读过全文的论文，「理论与假设」「研究方法」「数据与指标」三节要登录。
// 正式版按「两屏」在构建时算切点（桌面 1440×900，超过两屏后的第一个小节边界）；样稿先固定从理论与假设起。
// 锁住的小节仍写在 HTML 里（给搜索引擎），但用 hidden 隐藏，开浏览器的 AI 读页面文字时读不到。
const LOCKED_IDS = ['pp-theory-h', 'pp-methods-h', 'pp-data-h']
const lockable = computed(() => Boolean(study.value || full.value))
const locked = computed(() => lockable.value && !signedIn.value)
const lockedItems = computed(() => toc.value.filter((item) => LOCKED_IDS.includes(item.id)))
const lockedParts = computed(() => lockedItems.value.map((item) => item.label).join(sep.value))
const lockedCounts = computed(() => {
  const s = study.value, d = full.value
  const out = []
  if (s?.theories.length) out.push(t('auth.countTheories', { n: s.theories.length }))
  if (s?.hypotheses.length) out.push(t('auth.countHypotheses', { n: s.hypotheses.length }))
  const steps = s ? s.steps.reduce((n, g) => n + g.items.length, 0) : 0
  if (steps) out.push(t('auth.countSteps', { n: steps }))
  const vars = d ? d.groups.reduce((n, g) => n + g.items.length, 0) : 0
  if (vars) out.push(t('auth.countVars', { n: vars }))
  if (d?.controls.length) out.push(t('auth.countControls', { n: d.controls.length }))
  return out.join(sep.value)
})
// 12-27 用户改：不单摆登录框。锁住的第一节先露开头几条真实内容（最多 3 条），往下盖毛玻璃，登录表单放在里面。
// 这几条另外渲染一份，只在浏览器里、确认没登录后才出来；完整的几节仍写在 HTML 里、用 hidden 藏着（同上）。
const TEASER_ITEMS = 3
const teaser = computed(() => ({ 'pp-theory-h': 'theory', 'pp-methods-h': 'methods' })[lockedItems.value[0]?.id] || 'data')
const isLockedId = (id) => locked.value && lockedItems.value.some((item) => item.id === id || (item.children || []).some((child) => child.id === id))
function tocClick(event, id) {
  if (!isLockedId(id)) return
  event.preventDefault()
  openLogin('paper', { parts: lockedParts.value })
}
const spots = computed(() => toc.value.flatMap((item) => [item.id, ...(item.children || []).map((child) => child.id)]))
const active = ref('')
const at = computed(() => Math.max(0, toc.value.findIndex((item) => item.id === active.value || (item.children || []).some((child) => child.id === active.value))))
// px from the top of the window: a part is being read once its heading is above this line. A click on a link
// brings the heading to about 140px (the site's own offset for anchors), so the line is below that.
const READ_LINE = 180
let frame = 0
function track() {
  frame = 0
  let current = spots.value[0] || ''
  for (const id of spots.value) {
    const el = document.getElementById(id)
    // 隐藏的（登录墙锁住的）小节不算
    if (el && el.getClientRects().length && el.getBoundingClientRect().top <= READ_LINE) current = id
  }
  // At the foot of the page the last sections never reach the line.
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4 && toc.value.length) current = toc.value[toc.value.length - 1].id
  active.value = current
}
const onScroll = () => { if (!frame) frame = requestAnimationFrame(track) }
// A group of variables that is closed opens when the reader goes to it.
function reveal(id) {
  const el = document.getElementById(id)
  if (el?.tagName === 'DETAILS') el.open = true
}
onMounted(() => {
  // A link to a part of the page, opened directly: go there (and open the group if it is a closed one).
  const id = decodeURIComponent(window.location.hash.slice(1))
  if (spots.value.includes(id) && isLockedId(id)) openLogin('paper', { parts: lockedParts.value })
  else if (spots.value.includes(id)) { reveal(id); document.getElementById(id)?.scrollIntoView() }
  track()
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll, { passive: true })
})
onBeforeUnmount(() => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); if (frame) cancelAnimationFrame(frame) })
// 第一级是“研究”栏目（12-22 起不再有“研报库”）
</script>

<template>
  <article v-if="paper" class="page paper-page" :data-locale="code">
    <nav v-if="toc.length >= 5 && (signedIn || lockable)" class="pp-toc" :aria-label="t('resources.jpToc')">
      <ol>
        <li v-for="(item, index) in toc" :key="item.id" :class="{ 'is-done': index < at, 'is-active': index === at, 'is-locked': isLockedId(item.id) }">
          <a :href="isLockedId(item.id) ? undefined : `#${item.id}`" :role="isLockedId(item.id) ? 'button' : undefined" :tabindex="isLockedId(item.id) ? 0 : undefined" :aria-current="index === at ? 'location' : undefined" @click="tocClick($event, item.id)" @keydown.enter="tocClick($event, item.id)">{{ item.label }}<small v-if="isLockedId(item.id)" class="pp-toc-lock">{{ t('auth.tocLocked') }}</small></a>
          <ol v-if="item.children && index === at">
            <li v-for="child in item.children" :key="child.id" :class="{ 'is-active': child.id === active }"><a :href="`#${child.id}`" @click="isLockedId(child.id) ? tocClick($event, child.id) : reveal(child.id)">{{ child.label }}</a></li>
          </ol>
        </li>
      </ol>
    </nav>
    <BackLink :to="list" />
    <p class="pp-meta pp-meta-row"><a class="pp-journal" :href="`${list}?inst=${paper.journalId}`" :title="t('resources.jpJournalLink', { name: paper.journal })">{{ paper.journal }}</a><span>{{ date }}</span><span v-if="paper.ai" class="pp-core">{{ t('resources.jpAi') }}</span></p>
    <h1 class="pp-title" :lang="zhText(paper.title) ? 'zh' : 'en'">{{ paper.title }}</h1>
    <SaveReading :title="paper.title" />
    <p v-if="paper.original" class="pp-title-zh" :lang="zhText(paper.original) ? 'zh' : 'en'"><span class="pp-vh">{{ t('resources.jpOriginalTitle') }}: </span>{{ paper.original }}</p>
    <ul v-if="paper.people.length" class="pp-people" :aria-label="t('resources.jpAuthors')"><li v-for="(person, index) in paper.people" :key="index"><a v-if="authorHref(index)" :href="authorHref(index)" :title="t('resources.jaLink', { name: person.name })">{{ person.name }}</a><span v-else>{{ person.name }}</span><small v-if="person.org">{{ orgLabel(person.org, isZh) }}</small></li></ul>
    <p v-else-if="paper.authors.length" class="pp-authors"><span class="pp-vh">{{ t('resources.jpAuthors') }}: </span><template v-for="(name, index) in paper.authors" :key="index"><template v-if="index">{{ sep }}</template><a v-if="authorHref(index)" :href="authorHref(index)" :title="t('resources.jaLink', { name })">{{ name }}</a><template v-else>{{ name }}</template></template></p>

    <section class="pp-summary" aria-labelledby="pp-summary-h">
      <h2 id="pp-summary-h">{{ t('resources.jpSummary') }}</h2>
      <template v-if="paper.summary">
        <p class="pp-tldr">{{ paper.summary }}</p>
        <p class="pp-gen">{{ t('resources.jpSummaryNote') }}</p>
      </template>
      <p v-else class="pp-tldr is-missing">{{ t('resources.jpNoSummary') }}</p>
    </section>

    <p class="pp-actions">
      <a v-if="signedIn && paper.url" class="pp-primary" :href="paper.url" target="_blank" rel="noopener">{{ t(PLACES[paper.place] || 'resources.jpOpenOriginal') }}</a>
      <a :href="`${list}#paper=${encodeURIComponent(paper.slug)}`">{{ t('resources.jpOpenInList') }}</a>
    </p>
    <ReadAccess v-if="!signedIn && !lockable" kind="journal" />
    <template v-else>
    <p v-if="paper.gone" class="pp-gone">{{ t('resources.jpGone', { cite: paper.cite }) }}</p>
    <p v-else-if="paper.place" class="pp-gone">{{ t('resources.jpFind', { cite: paper.cite }) }}</p>

    <section v-if="abstract" class="pp-section pp-abstract" aria-labelledby="pp-abstract-h">
      <h2 id="pp-abstract-h">{{ t('resources.jpAbstract') }}</h2>
      <div class="pp-abs" :class="{ 'is-two': abstract.length > 1 }">
        <div v-for="part in abstract" :key="part.kind" class="pp-abs-part" :class="{ 'is-long': abstract.length === 1 && part.text.length > 2200 }">
          <h3 v-if="partLabel(part)">{{ partLabel(part) }}</h3>
          <p :lang="part.lang">{{ part.text }}</p>
        </div>
      </div>
      <p v-if="abstract.some((part) => part.kind === 'translation')" class="pp-gen">{{ t('resources.jpAbstractNote') }}</p>
    </section>

    <section v-if="signedIn && files" class="pp-section pp-files" aria-labelledby="pp-files-h">
      <h2 id="pp-files-h">{{ filesTitle }}</h2>
      <ul>
        <li v-for="file in files.items" :key="file.name">
          <span class="pp-file-name"><strong>{{ t(`resources.jpFile_${file.kind}`) }}</strong><small>{{ fileLine(file) }}</small></span>
          <a v-if="file.url" :href="file.url" :download="file.name" :aria-label="`${t('resources.jpFileGet')} ${t(`resources.jpFile_${file.kind}`)} ${file.ext} ${file.size}`">{{ t('resources.jpFileGet') }}</a>
          <span v-else class="pp-file-bad">{{ t('resources.jpFileBroken') }}</span>
        </li>
      </ul>
      <p v-if="files.items.some((file) => file.url)" class="pp-gen">{{ t('resources.jpFilesNote', { journal: paper.journal }) }}</p>
    </section>

    <section class="pp-section" aria-labelledby="pp-class-h">
      <h2 id="pp-class-h">{{ paper.tagged ? t('resources.jpAngle') : t('resources.jpInfo') }}</h2>
      <dl class="pp-kvs">
        <div v-for="facet in paper.facets" :key="facet.key"><dt>{{ t(`resources.jlTag_${facet.key}`) }}</dt><dd><span v-if="facet.note" class="pp-data-note">{{ facet.note }}</span><template v-for="(value, index) in facet.values" :key="value.id"><span v-if="index"> · </span><a :href="`${list}?${facet.param}=${value.id}`" :title="t('resources.jpFilterBy', { name: value.name })">{{ value.name }}</a></template></dd></div>
        <div v-if="paper.theory"><dt>{{ t('resources.jlTheory') }}</dt><dd>{{ paper.theory }}</dd></div>
        <div v-if="paper.datasets.length"><dt>{{ t('resources.jlDatasets') }}</dt><dd>{{ paper.datasets.join(sep) }}</dd></div>
        <div v-if="paper.newData"><dt>{{ t('resources.jlNewData') }}</dt><dd>{{ t('resources.jpNewDataValue') }}</dd></div>
        <div><dt>{{ t('resources.jpJournal') }}</dt><dd>{{ paper.journal }}</dd></div>
        <div><dt>{{ t('resources.jpDate') }}</dt><dd>{{ date }}</dd></div>
        <div v-if="paper.cite"><dt>{{ t('resources.jpCite') }}</dt><dd>{{ paper.cite }}</dd></div>
        <div v-if="paper.doi && signedIn"><dt>DOI</dt><dd class="pp-code"><a :href="paper.url" target="_blank" rel="noopener">{{ paper.doi }}</a></dd></div>
      </dl>
    </section>

    <section v-if="recog" class="pp-section pp-recog" aria-labelledby="pp-recog-h">
      <h2 id="pp-recog-h">{{ t('resources.jpRecog') }}</h2>
      <dl class="pp-kvs">
        <div v-if="recog.grants.length"><dt>{{ t('resources.jpRecogGrants') }}</dt><dd><ul class="pp-recog-list"><li v-for="(g, index) in recog.grants" :key="index">{{ g.name }}<span v-if="g.code" class="pp-recog-code">{{ g.code }}</span></li></ul></dd></div>
        <div v-if="recog.meetings.length"><dt>{{ t('resources.jpRecogMeetings') }}</dt><dd>{{ recog.meetings.join(sep) }}</dd></div>
        <div v-if="recog.places.length"><dt>{{ t('resources.jpRecogPlaces') }}</dt><dd><template v-if="placesOpen || recog.places.length <= 6">{{ recog.places.join(sep) }}</template><template v-else>{{ recog.places.slice(0, 6).join(sep) }}{{ t('resources.jpRecogMore', { n: recog.places.length }) }}<button type="button" class="pp-recog-more" @click="placesOpen = true">{{ t('resources.jpRecogShowAll') }}</button></template></dd></div>
        <div v-if="recog.awards.length"><dt>{{ t('resources.jpRecogAwards') }}</dt><dd>{{ recog.awards.join(sep) }}</dd></div>
      </dl>
      <p class="pp-gen">{{ t('resources.jpRecogNote') }}</p>
    </section>

    <template v-if="study">
      <section class="pp-section pp-study" aria-labelledby="pp-study-h">
        <h2 id="pp-study-h">{{ t('resources.jpStudy') }}</h2>
        <dl class="pp-kvs">
          <div v-if="study.question"><dt>{{ t('resources.jpQuestion') }}</dt><dd><Line :text="study.question" /></dd></div>
          <div v-if="study.object"><dt>{{ t('resources.jpObject') }}</dt><dd><Line :text="study.object" /></dd></div>
          <div v-if="study.version"><dt>{{ t('resources.jpVersion') }}</dt><dd>{{ t(`resources.jpVersion_${study.version.kind}`, { dated: study.version.dated }) }}<template v-if="study.differs"><br>{{ t('resources.jpDiffers') }}<Line :text="study.differs" /></template><template v-else-if="study.version.uncompared"><br>{{ t('resources.jpUncompared') }}</template></dd></div>
        </dl>
      </section>

    </template>

    <div v-if="locked && auth.ready" class="pp-lock">
      <div class="pp-under" inert aria-hidden="true">
        <section v-if="teaser === 'theory'" class="pp-section pp-study">
          <h2>{{ t('resources.jpTheory') }}</h2>
          <dl class="pp-kvs">
            <div v-if="study.theories.length"><dt>{{ t('resources.jpTheories') }}</dt><dd><ul class="pp-points"><li v-for="(item, index) in study.theories.slice(0, TEASER_ITEMS)" :key="index"><strong>{{ item.name }}</strong><small v-if="item.page" class="pp-page">{{ t('resources.jpPage', { n: item.page }) }}</small><Rich :blocks="item.use" /></li></ul></dd></div>
            <div v-else-if="study.hypotheses.length"><dt>{{ t('resources.jpHypotheses') }}</dt><dd><ul class="pp-points"><li v-for="(item, index) in study.hypotheses.slice(0, TEASER_ITEMS)" :key="index"><strong>{{ item.label }}</strong><p>{{ item.text }}</p></li></ul></dd></div>
            <div v-else-if="study.contributions.length"><dt>{{ t('resources.jpContributions') }}</dt><dd><ol class="pp-steps pp-points"><li v-for="(item, index) in study.contributions.slice(0, TEASER_ITEMS)" :key="index">{{ item }}</li></ol></dd></div>
            <div v-else-if="study.model.length"><dt>{{ t('resources.jpModel') }}</dt><dd class="pp-rich"><Rich :blocks="study.model.slice(0, TEASER_ITEMS)" /></dd></div>
          </dl>
        </section>
        <section v-else-if="teaser === 'methods'" class="pp-section pp-study">
          <h2>{{ t('resources.jpMethods') }}</h2>
          <dl class="pp-kvs">
            <div v-for="group in study.steps.slice(0, 1)" :key="group.step"><dt>{{ t(`resources.jpStep_${group.step}`) }}</dt><dd><ul class="pp-points"><li v-for="(item, index) in group.items.slice(0, TEASER_ITEMS)" :key="index"><strong>{{ item.name }}</strong><Rich :blocks="item.how" /></li></ul></dd></div>
          </dl>
        </section>
        <section v-else class="pp-section pp-data">
          <h2>{{ t('resources.jpData') }}</h2>
          <dl class="pp-kvs">
            <div><dt>{{ t('resources.jpSample') }}</dt><dd>{{ full.sample }}</dd></div>
            <div v-if="full.period"><dt>{{ t('resources.jpPeriod') }}</dt><dd>{{ full.period }}</dd></div>
          </dl>
        </section>
      </div>
      <LoginCover :title="t('auth.gatePaperTitle', { n: lockedItems.length, parts: lockedParts })" :lead="t('auth.gatePaperText', { counts: lockedCounts })" />
    </div>
    <div class="pp-locked" :class="{ 'iqf-locked': lockable }" :hidden="locked || undefined">
    <template v-if="study">
      <section v-if="study.theories.length || study.model.length || study.hypotheses.length || study.contributions.length" class="pp-section pp-study" aria-labelledby="pp-theory-h">
        <h2 id="pp-theory-h">{{ t('resources.jpTheory') }}</h2>
        <dl class="pp-kvs">
          <div v-if="study.theories.length" id="pp-theories"><dt>{{ t('resources.jpTheories') }}</dt><dd><ul class="pp-points"><li v-for="(item, index) in study.theories" :key="index"><strong><Line :text="item.name" /></strong><span v-if="item.coined" aria-hidden="true"> ※</span><small v-if="item.page" class="pp-page">{{ t('resources.jpPage', { n: item.page }) }}</small><Rich :blocks="item.use" /></li></ul></dd></div>
          <div v-if="study.model.length" id="pp-model"><dt>{{ t('resources.jpModel') }}</dt><dd class="pp-rich"><Rich :blocks="study.model" /></dd></div>
          <div v-if="study.hypotheses.length" id="pp-hypotheses"><dt>{{ t('resources.jpHypotheses') }}</dt><dd><ul class="pp-points"><li v-for="(item, index) in study.hypotheses" :key="index"><strong>{{ item.label }}</strong><small v-if="item.page" class="pp-page">{{ t('resources.jpPage', { n: item.page }) }}</small><p><Line :text="item.text" /></p></li></ul></dd></div>
          <div v-if="study.contributions.length" id="pp-contributions"><dt>{{ t('resources.jpContributions') }}</dt><dd><ol class="pp-steps pp-points"><li v-for="(item, index) in study.contributions" :key="index"><Line :text="item" /></li></ol></dd></div>
        </dl>
      </section>

      <section class="pp-section pp-study" aria-labelledby="pp-methods-h">
        <h2 id="pp-methods-h">{{ t('resources.jpMethods') }}</h2>
        <dl class="pp-kvs">
          <div v-for="group in study.steps" :id="`pp-step-${group.step}`" :key="group.step"><dt>{{ t(`resources.jpStep_${group.step}`) }}</dt><dd><ul class="pp-points"><li v-for="(item, index) in group.items" :key="index"><strong><Line :text="item.name" /></strong><Rich :blocks="item.how" /></li></ul></dd></div>
        </dl>
        <p class="pp-gen">{{ t(study.version ? 'resources.jpStudyNoteOverseas' : 'resources.jpStudyNote') }}</p>
      </section>
    </template>

    <section v-if="full" class="pp-section pp-data" aria-labelledby="pp-data-h">
      <h2 id="pp-data-h">{{ t('resources.jpData') }}</h2>
      <dl id="pp-data-sample" class="pp-kvs">
        <div><dt>{{ t('resources.jpSample') }}</dt><dd><Line :text="full.sample" /></dd></div>
        <div v-if="full.period"><dt>{{ t('resources.jpPeriod') }}</dt><dd>{{ full.period }}</dd></div>
        <div v-if="full.filters.length"><dt>{{ t('resources.jpFilters') }}</dt><dd><ol class="pp-steps"><li v-for="(step, index) in full.filters" :key="index"><Line :text="step" /></li></ol></dd></div>
        <div v-if="full.sources.length"><dt>{{ t('resources.jpSources') }}</dt><dd><ul class="pp-sources"><li v-for="source in full.sources" :key="source.name"><strong>{{ source.name }}</strong><template v-if="source.provides">{{ colon }}{{ source.provides }}</template><small v-if="source.page" class="pp-page">{{ t('resources.jpPage', { n: source.page }) }}</small></li></ul></dd></div>
      </dl>
      <details v-for="group in full.groups" :id="`pp-role-${group.role}`" :key="group.role" class="pp-vars" :open="OPEN.includes(group.role)">
        <summary>{{ t(`resources.jpRole_${group.role}`) }}<span class="pp-count">{{ group.items.length }}</span></summary>
        <ul>
          <li v-for="(item, index) in group.items" :key="index">
            <p class="pp-var-name">{{ item.name }}<span v-if="item.original" class="pp-original" lang="en"> {{ item.original }}</span><code v-if="item.symbol"><Line :text="item.symbol" /></code><span v-if="item.coined" aria-hidden="true"> ※</span><small v-if="item.page" class="pp-page">{{ t('resources.jpPage', { n: item.page }) }}</small></p>
            <p class="pp-var-how" :class="{ 'is-missing': !item.measure }"><Line :text="item.measure || t('resources.jpNoMeasure')" /></p>
          </li>
        </ul>
      </details>
      <details v-if="full.controls.length" id="pp-controls" class="pp-vars" open>
        <summary>{{ t('resources.jpControls') }}<span class="pp-count">{{ full.controls.length }}</span></summary>
        <p class="pp-controls"><template v-for="(item, index) in full.controls" :key="index"><span v-if="index">{{ sep }}</span><span class="pp-control">{{ item.name }}<span v-if="item.original" class="pp-original" lang="en"> {{ item.original }}</span><code v-if="item.symbol"><Line :text="item.symbol" /></code><span v-if="item.coined" aria-hidden="true"> ※</span></span></template></p>
      </details>
      <p class="pp-gen">{{ t('resources.jpDataNote') }}<template v-if="coined"> {{ t('resources.jpCoined') }}</template></p>
    </section>
    </div>

    <section v-if="paper.related.length" class="pp-section" aria-labelledby="pp-similar-h">
      <h2 id="pp-similar-h">{{ t('resources.jpRelated') }}</h2>
      <ul class="pp-similar">
        <li v-for="item in paper.related" :key="item.slug">
          <a :href="withBase(journalSitePath(item.slug, code))"><span class="pp-similar-title" :lang="zhText(item.title) ? 'zh' : 'en'">{{ item.title }}</span><small>{{ item.journal }} · {{ item.date }}</small></a>
        </li>
      </ul>
    </section>

    <p v-if="paper.atlasPath" class="pp-note">{{ t('resources.jpAtlas') }}<a :href="withBase(paper.atlasPath)">{{ t('resources.jpAtlasLink') }}</a></p>
    <p class="pp-note">{{ t('resources.jpNote') }}</p>
    </template>
  </article>
</template>

<style scoped src="../papers/paperPage.css"></style>
<style scoped>
.pp-recog-list { margin: 0; padding: 0; list-style: none; }
.pp-recog-list li { margin: 0; }
.pp-recog-code { margin-inline-start: 8px; color: var(--muted); font-variant-numeric: tabular-nums; }
.pp-recog-more { margin-inline-start: 8px; padding: 0; border: 0; background: none; color: var(--vp-c-brand-1); font: inherit; cursor: pointer; }
.pp-recog-more:hover { text-decoration: underline; }
/* The yellow dot of the radar's paper page (its "core" mark), here for papers that use or study AI. */
.pp-core { display: inline-flex; align-items: center; gap: 6px; color: var(--ink); font-weight: 600; }
.pp-core::before { content: ''; inline-size: 10px; block-size: 10px; border-radius: 50%; background: var(--accent); border: 1.5px solid var(--ink); }
/* The journal as a tag in front of the date: it leads to the list with only this journal's papers. */
.pp-meta-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; }
.paper-page .pp-journal { padding: 1px 10px; border: 1px solid var(--control, var(--rule)); border-radius: 6px; color: var(--ink); font-size: 13.5px; text-decoration: none; }
.paper-page .pp-journal:hover, .paper-page .pp-journal:focus-visible { border-color: currentColor; }
.pp-note + .pp-note { margin-block-start: 10px !important; }
/* An author who has a page of their own: the underline is plain to see, so the name reads as a link. */
.paper-page .pp-people a, .paper-page .pp-authors a { text-decoration-color: var(--muted); }
.paper-page .pp-people a:hover, .paper-page .pp-authors a:hover { text-decoration-color: currentColor; }
/* The abstract: the translation and the original side by side on a wide page, one under the other on a narrow one. */
.pp-abs { display: grid; gap: 18px 40px; }
.pp-abs.is-two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.pp-abs-part h3 { margin: 0 0 6px; font-family: var(--font-ui); font-size: 13px; font-weight: 500; line-height: 20px; color: var(--muted); }
.pp-abs-part p { margin: 0 !important; font-size: 15.5px; line-height: 27px; color: var(--ink); overflow-wrap: anywhere; }
.pp-abs-part p[lang="en"] { font-size: 15px; line-height: 25px; }
.pp-abstract .pp-gen { margin-block-start: 10px !important; }
/* A long abstract shown alone (a Chinese journal's English abstract) is set in two columns, like a journal page. */
.pp-abs-part.is-long p { columns: 2; column-gap: 40px; }
@media (max-width: 860px) { .pp-abs.is-two { grid-template-columns: minmax(0, 1fr); } .pp-abs-part.is-long p { columns: 1; } }
/* Authors with their institutions: one author to a cell, the institution after the name. */
.pp-people { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px 28px; margin-block-start: 14px !important; }
.pp-people li { display: flex; flex-wrap: wrap; align-content: flex-start; align-items: baseline; column-gap: 8px; font-size: 15px; line-height: 24px; }
.pp-people small { color: var(--muted); font-size: 13.5px; line-height: 22px; }
.pp-people small:lang(en) { flex-basis: 100%; }
/* The files published with the paper: a line to a file, its download at the end of the line. */
.pp-files ul { border-block-start: 1px solid var(--rule); }
.pp-files li { display: flex; align-items: center; justify-content: space-between; gap: 8px 20px; padding-block: 9px; border-block-end: 1px solid var(--rule); }
.pp-file-name { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 12px; font-size: 14.5px; line-height: 23px; }
.pp-file-name strong { font-weight: 600; }
.pp-file-name small { color: var(--muted); font-size: 13.5px; }
.paper-page .pp-files li a { flex: none; padding: 3px 14px; border: 1px solid var(--control, var(--rule)); border-radius: 6px; font-size: 13.5px; line-height: 22px; text-decoration: none; }
.paper-page .pp-files li a:hover, .paper-page .pp-files li a:focus-visible { border-color: currentColor; }
.pp-file-bad { color: var(--muted); font-size: 13.5px; line-height: 22px; }
/* The data description on its own line; the kinds of data follow, smaller, as links to the list. */
.pp-data-note { display: block; }
.pp-data-note ~ a, .pp-data-note ~ span { color: var(--muted); font-size: 13.5px; }
/* Data & Variables: what was read from the full text. Groups are separated by thin rules; a group
   opens and closes on its heading line. */
.pp-steps, .pp-sources { margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; }
.pp-steps { counter-reset: step; }
.pp-steps li { counter-increment: step; display: grid; grid-template-columns: 1.6em minmax(0, 1fr); }
.pp-steps li::before { content: counter(step) '.'; color: var(--muted); font-variant-numeric: tabular-nums; }
.pp-page { margin-inline-start: 8px; color: var(--muted); font-size: 12.5px; font-weight: 400; white-space: nowrap; }
.pp-vars { margin-block-start: 14px; border-block-start: 1px solid var(--rule); }
.pp-vars summary { display: flex; align-items: center; gap: 8px; padding-block: 10px; cursor: pointer; font-size: 14.5px; line-height: 22px; font-weight: 600; list-style: none; }
.pp-vars summary::-webkit-details-marker { display: none; }
.pp-vars summary::after { content: '+'; margin-inline-start: auto; color: var(--muted); font-weight: 400; font-size: 18px; line-height: 22px; }
.pp-vars[open] summary::after { content: '−'; }
.pp-vars summary:hover { text-decoration: underline; text-underline-offset: 4px; }
.pp-count { padding-inline: 7px; border-radius: 6px; background: var(--surface); color: var(--muted); font-size: 12.5px; line-height: 20px; font-weight: 400; font-variant-numeric: tabular-nums; }
.pp-vars > ul { display: grid; gap: 12px; padding-block-end: 6px !important; }
.pp-var-name { font-size: 14.5px; line-height: 23px; font-weight: 600; }
.pp-var-how { margin-block-start: 2px !important; font-size: 14.5px; line-height: 23px; }
.pp-var-how.is-missing { color: var(--muted); font-size: 13.5px; }
.pp-vars code { margin-inline-start: 6px; padding: 1px 6px; border-radius: 6px; background: var(--surface); font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12.5px; font-weight: 400; overflow-wrap: anywhere; }
.pp-controls { padding-block-end: 6px; font-size: 14.5px; line-height: 28px; }
/* Question, theory and methods: a name on its own line, what it does here under it; rows of a list are set apart. */
.pp-points { margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
.pp-points strong { font-weight: 600; }
.pp-points p { margin: 1px 0 0 !important; font-size: 14.5px; line-height: 23px; }
/* Paragraphs and equations (Rich): a paragraph to a thought, an equation centred on a line of its own. */
.pp-study :deep(.pp-par) { margin: 1px 0 0 !important; font-size: 14.5px; line-height: 23px; overflow-wrap: anywhere; }
.pp-study :deep(.pp-par + .pp-par) { margin-block-start: 7px !important; }
.pp-study :deep(.pp-math) { margin-block: 10px; padding-block: 2px; overflow-x: auto; overflow-y: hidden; text-align: center; }
.pp-study :deep(.katex-display) { margin: 0; }
.pp-study :deep(.katex) { font-size: 1.06em; }
.pp-study :deep(.pp-math .katex) { font-size: 1.12em; }
.pp-study :deep(.pp-tex) { font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 13px; overflow-wrap: anywhere; }
.pp-rich > :deep(.pp-par:first-child) { margin-block-start: 0 !important; }
/* The name an overseas paper itself uses, after its Chinese translation. */
.pp-original { margin-inline-start: 4px; color: var(--muted); font-weight: 400; }
.pp-study .pp-kvs { gap: 12px; }
.pp-study > .pp-gen { margin-block-start: 14px !important; padding-block-start: 12px; border-block-start: 1px solid var(--rule); }
.pp-data > .pp-gen { margin-block-start: 14px !important; padding-block-start: 12px; border-block-start: 1px solid var(--rule); }
/* The page's contents in the margin: a thin line with a dot for each section; passed sections are filled. */
.paper-page [id] { scroll-margin-block-start: 134px; }
.pp-toc { display: none; }
@media (min-width: 1400px) {
  .pp-toc { display: block; position: fixed; inset-block-start: 132px; inset-inline-start: calc(50% + 540px + 36px); inline-size: min(172px, calc(50vw - 540px - 52px)); max-block-size: calc(100vh - 190px); overflow-y: auto; scrollbar-width: none; font-family: var(--font-ui); }
}
.pp-toc ol { margin: 0; padding: 0; list-style: none; }
.pp-toc > ol > li { position: relative; padding-inline-start: 18px; padding-block-end: 12px; }
.pp-toc > ol > li:last-child { padding-block-end: 0; }
.pp-toc > ol > li::before { content: ''; position: absolute; inset-inline-start: 3px; inset-block: 9px -9px; inline-size: 1px; background: var(--rule); }
.pp-toc > ol > li:last-child::before { display: none; }
.pp-toc > ol > li::after { content: ''; position: absolute; inset-inline-start: 0; inset-block-start: 6px; box-sizing: border-box; inline-size: 7px; block-size: 7px; border-radius: 50%; border: 1px solid var(--control); background: var(--bg); }
.pp-toc > ol > li.is-done::before { background: var(--ink); }
.pp-toc > ol > li.is-done::after, .pp-toc > ol > li.is-active::after { border-color: var(--ink); background: var(--ink); }
.pp-toc a { display: block; color: var(--muted); font-size: 12.5px; line-height: 18px; text-decoration: none; }
.pp-toc a:hover { color: var(--ink); }
.pp-toc li.is-active > a { color: var(--ink); font-weight: 600; }
.pp-toc ol ol { display: grid; gap: 5px; margin-block-start: 7px; }
.pp-toc ol ol a { font-size: 12px; line-height: 17px; }
.pp-toc ol ol li.is-active > a { font-weight: 500; }
/* 登录墙样稿：目录里锁住的小节照常列出、灰着，点了弹出登录 */
.pp-toc li.is-locked > a { color: var(--muted); cursor: pointer; }
.pp-toc li.is-locked > a:hover { color: var(--ink); }
.pp-toc-lock { display: block; color: var(--muted); font-size: 11px; line-height: 15px; }
.pp-locked[hidden] { display: none; }
/* 登录墙样稿：锁住那一节的开头几条和登录遮罩叠在同一格，高度取两者大的那个；开头几条最多露 520px，底下淡出。
   遮罩上沿 56px 从半透明渐变到不透明，第一行就有点糊；毛玻璃和渐变写在同一个元素上（Chrome 里分开写模糊会失效）。 */
.pp-lock { display: grid; overflow: hidden; }
.pp-lock > * { grid-area: 1 / 1; min-inline-size: 0; }
.pp-under { max-block-size: 520px; overflow: hidden; user-select: none;
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 96px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 96px), transparent); }
.pp-lock :deep(.login-cover) { position: relative; inset: auto; z-index: 1; overflow: visible; padding: 64px 16px 24px; align-items: flex-start;
  -webkit-mask-image: linear-gradient(to bottom, rgb(0 0 0 / 0.45), #000 56px); mask-image: linear-gradient(to bottom, rgb(0 0 0 / 0.45), #000 56px); }
.pp-lock :deep(.lc-card) { margin-block: 0; }
</style>
