<script setup>
// The panel that slides in from the right when a title is clicked on 顶刊新论文
// (OverseasLatest.vue, kind="journals"): the same paper as its own page (JournalPaperPage.vue),
// without leaving the list. It looks and behaves like the paper radar's drawer and uses its
// styles (radar/papers.css): Esc or the dimmed area closes it, ← → move through the list as
// filtered, focus stays inside while it is open and goes back to the row afterwards.
// The list owns which paper is open and the address; this component only shows it.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { orgLabel } from '../../orgNames.mjs'
import { journalSitePath, journalView } from './journalPaper.mjs'
import { authorSitePath } from './journalAuthor.mjs'
import '../radar/papers.css'
import { auth, signedIn } from '../../auth.js'
import { track } from '../../analytics.js'
import LoginCover from '../auth/LoginCover.vue'
import ReadAccess from '../auth/ReadAccess.vue'

const props = defineProps({
  item: { type: Object, default: null },        // the open paper (a site.json item), or null
  research: { type: Object, required: true },   // { sources, items, tags }
  index: { type: Number, default: -1 },         // its place in the filtered list, -1 when filtered out
  total: { type: Number, default: 0 },
})
const emit = defineEmits(['close', 'step', 'open', 'filter'])
const { t, code, fmt, isZh } = useI18n()

const mounted = ref(false)
const drawer = ref(null)
const closeButton = ref(null)
const paper = computed(() => (props.item ? journalView(props.item, props.research, code.value) : null))
const date = computed(() => {
  const d = paper.value?.date || ''
  if (!d) return ''
  if (d.length === 7) return fmt.month(d)
  return isZh.value ? `${d.slice(0, 4)} 年 ${Number(d.slice(5, 7))} 月 ${Number(d.slice(8, 10))} 日` : fmt.date(d)
})
const pageHref = (slug) => withBase(journalSitePath(slug, code.value))
const authorHref = (index) => { const id = paper.value?.authorPages?.[index]; return id ? withBase(authorSitePath(id, code.value)) : '' }
const zhText = (text) => /[㐀-鿿]/.test(text)
const sep = computed(() => (isZh.value ? '、' : ', '))
// Measure the rendered sample, including line wrapping after a resize or paper change.
const sample = ref(null)
const sampleMid = ref(0)
watch(sample, (el, _, cleanup) => {
  if (!el) return
  const under = el.closest('.jp-under')
  const measure = () => {
    const row = el.getBoundingClientRect()
    sampleMid.value = Math.round(row.top + row.height / 2 - under.getBoundingClientRect().top)
  }
  const observer = new ResizeObserver(measure)
  observer.observe(el)
  observer.observe(under)
  cleanup(() => observer.disconnect())
  measure()
}, { flush: 'post' })
const locked = computed(() => Boolean(paper.value?.brief) && auth.ready && !signedIn.value)
// A plain click on a related paper swaps the panel; with a modifier key the link opens its page.
function onRelated(event, slug) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  emit('open', slug)
}

let previousFocus = null
let savedOverflow = ''
function onKey(event) {
  if (!props.item || !drawer.value) return
  if (event.key === 'Escape') { event.preventDefault(); emit('close'); return }
  if (event.target.closest('input,select,textarea') && event.key !== 'Tab') return
  if (event.key === 'Tab') {
    const focusable = [...drawer.value.querySelectorAll('a[href],button,input,select,textarea')].filter((el) => !el.disabled && !el.closest('[inert]') && el.getClientRects().length)
    const first = focusable[0], last = focusable.at(-1)
    if (event.shiftKey && (document.activeElement === first || !drawer.value.contains(document.activeElement))) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && (document.activeElement === last || !drawer.value.contains(document.activeElement))) { event.preventDefault(); first?.focus() }
  }
  if (event.key === 'ArrowLeft') { event.preventDefault(); emit('step', -1) }
  if (event.key === 'ArrowRight') { event.preventDefault(); emit('step', 1) }
}
watch(() => props.item, async (now, before) => {
  if (typeof document === 'undefined') return
  if (now && now !== before) track('paper-open', { source: 'journal', id: String(now.p || '').slice(0, 120) })
  if (now && !before) {
    previousFocus = document.activeElement
    savedOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
  if (!now && before) document.body.style.overflow = savedOverflow
  document.getElementById('app')?.toggleAttribute('inert', Boolean(now))
  await nextTick()
  if (now) { closeButton.value?.focus({ preventScroll: true }); drawer.value?.scrollTo({ top: 0 }) }
  else if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
})
onMounted(() => { mounted.value = true; document.addEventListener('keydown', onKey) })
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  if (props.item) document.body.style.overflow = savedOverflow
  document.getElementById('app')?.removeAttribute('inert')
})
// A link that does not lead to the paper's own page says so.
const PLACES = { issue: 'resources.jpOpenIssue', home: 'resources.jpOpenHome' }
</script>

<template>
  <Teleport v-if="mounted" to="body">
    <div v-if="paper" class="radar-paper-overlay jp-overlay" :data-locale="code">
      <div class="rp-scrim" aria-hidden="true" @click="emit('close')"></div>
      <aside ref="drawer" class="rp-drawer" role="dialog" aria-modal="true" aria-labelledby="journal-paper-title">
        <header class="rp-drawer-head"><p>{{ date }} · {{ paper.journal }}</p><button ref="closeButton" type="button" @click="emit('close')">{{ t('papers.close') }}</button></header>
        <div class="rp-drawer-body">
          <h2 id="journal-paper-title" class="rp-drawer-title" :lang="zhText(paper.title) ? 'zh' : 'en'">{{ paper.title }}</h2>
          <p v-if="paper.original" class="jp-original" :lang="zhText(paper.original) ? 'zh' : 'en'"><span class="rp-vh">{{ t('resources.jpOriginalTitle') }}: </span>{{ paper.original }}</p>
          <ul v-if="paper.people.length" class="jp-people" :aria-label="t('resources.jpAuthors')"><li v-for="(person, index) in paper.people" :key="index"><a v-if="authorHref(index)" class="jp-author" :href="authorHref(index)" :title="t('resources.jaLink', { name: person.name })">{{ person.name }}</a><span v-else>{{ person.name }}</span><small v-if="person.org">{{ orgLabel(person.org, isZh) }}</small></li></ul>
          <div v-else-if="paper.authors.length" class="rp-drawer-authors"><p><span class="rp-vh">{{ t('resources.jpAuthors') }}: </span><template v-for="(name, index) in paper.authors" :key="index"><template v-if="index">{{ sep }}</template><a v-if="authorHref(index)" class="jp-author" :href="authorHref(index)" :title="t('resources.jaLink', { name })">{{ name }}</a><template v-else>{{ name }}</template></template></p></div>
          <p class="rp-drawer-tldr" :class="{ 'is-missing': !paper.summary }"><span v-if="paper.ai" class="rp-core-mark">{{ t('resources.jpAi') }}</span>{{ paper.summary || t('resources.jpNoSummary') }}</p>
          <p v-if="paper.summary" class="rp-status">{{ t('resources.jpSummaryNote') }}</p>
          <p class="rp-drawer-actions"><a v-if="signedIn && paper.url" class="rp-action-primary" :href="paper.url" target="_blank" rel="noopener">{{ t(PLACES[paper.place] || 'resources.jpOpenOriginal') }}</a><a :href="pageHref(paper.slug)">{{ t('resources.jpOpenPage') }}</a></p>
          <ReadAccess v-if="!signedIn && !paper.brief" kind="journal" :key="paper.slug" />
          <template v-else>
          <p v-if="paper.gone" class="rp-status jp-gone">{{ t('resources.jpGone', { cite: paper.cite }) }}</p>
          <p v-else-if="paper.place" class="rp-status jp-gone">{{ t('resources.jpFind', { cite: paper.cite }) }}</p>
          <p v-if="signedIn && paper.hasFiles" class="jp-more"><a :href="`${pageHref(paper.slug)}#pp-files-h`">{{ t(paper.hasFiles === 1 ? 'resources.jpFilesMore' : 'resources.jpFilesMoreOther') }} →</a></p>
          <section v-if="paper.tagged" class="rp-drawer-section"><h3>{{ t('resources.jpAngle') }}</h3><dl class="rp-kvs">
            <div v-for="facet in paper.facets" :key="facet.key"><dt>{{ t(`resources.jlTag_${facet.key}`) }}</dt><dd class="jp-tags"><span v-if="facet.note" class="jp-data-note">{{ facet.note }}</span><button v-for="value in facet.values" :key="value.id" type="button" :title="t('resources.jpFilterBy', { name: value.name })" @click="emit('filter', facet.key, value.id)">{{ value.name }}</button></dd></div>
            <div v-if="paper.theory"><dt>{{ t('resources.jlTheory') }}</dt><dd>{{ paper.theory }}</dd></div>
            <div v-if="paper.datasets.length"><dt>{{ t('resources.jlDatasets') }}</dt><dd>{{ paper.datasets.join(sep) }}</dd></div>
            <div v-if="paper.newData"><dt>{{ t('resources.jlNewData') }}</dt><dd>{{ t('resources.jpNewDataValue') }}</dd></div>
          </dl></section>
          <div class="jp-tail" :style="{ '--sample-mid': sampleMid + 'px' }" :class="{ 'jp-lock': locked }">
            <div class="jp-under" :inert="locked || undefined" :aria-hidden="locked || undefined">
              <section v-if="paper.brief" class="rp-drawer-section"><h3>{{ t('resources.jpData') }}</h3><dl class="rp-kvs">
                <div><dt>{{ t('resources.jpSample') }}</dt><dd ref="sample">{{ paper.brief.sample }}</dd></div>
                <div v-if="paper.brief.period"><dt>{{ t('resources.jpPeriod') }}</dt><dd>{{ paper.brief.period }}</dd></div>
                <div v-if="paper.brief.sources.length"><dt>{{ t('resources.jpSources') }}</dt><dd>{{ paper.brief.sources.join(sep) }}</dd></div>
              </dl></section>
              <p v-if="paper.brief" class="jp-more"><a :href="`${pageHref(paper.slug)}#pp-data-h`">{{ t('resources.jpDataMore', { v: paper.brief.variables, c: paper.brief.controls }) }} →</a></p>
              <section v-if="paper.related.length" class="rp-drawer-section"><h3>{{ t('resources.jpRelated') }}</h3><ul class="rp-similar"><li v-for="other in paper.related" :key="other.slug"><a class="vp-raw" :href="pageHref(other.slug)" @click="onRelated($event, other.slug)"><span :lang="zhText(other.title) ? 'zh' : 'en'">{{ other.title }}</span><small>{{ other.journal }} · {{ other.date }}</small></a></li></ul></section>
            </div>
            <LoginCover v-if="locked" :key="paper.slug" :title="t('auth.drawerCoverTitle')" :lead="t('auth.drawerCoverLead')" />
          </div>
          </template>
          <nav class="rp-drawer-pager" :aria-label="t('papers.pager')"><button type="button" :disabled="index <= 0" @click="emit('step', -1)">{{ t('papers.previous') }}</button><span>{{ t('papers.keysHint') }}</span><button type="button" :disabled="index < 0 || index >= total - 1" @click="emit('step', 1)">{{ t('papers.next') }}</button></nav>
        </div>
      </aside>
    </div>
  </Teleport>
</template>

<style>
/* Only what the radar's drawer has no rule for: the original title under the translated one, and tags as buttons. */
.jp-overlay .jp-people { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px 20px; margin: 12px 0 0; padding: 0; list-style: none; }
.jp-overlay .jp-people li { display: flex; flex-wrap: wrap; align-content: flex-start; align-items: baseline; column-gap: 8px; font-size: 14px; line-height: 22px; }
.jp-overlay .jp-people small { color: var(--muted); font-size: 13px; }
.jp-overlay .jp-people small:lang(en) { flex-basis: 100%; }
/* An author who has a page: the name is a link to it. */
.jp-overlay .jp-author { text-decoration: underline; text-decoration-color: var(--muted); text-underline-offset: 4px; }
.jp-overlay .jp-author:hover { text-decoration-color: currentColor; }
.jp-overlay .jp-original { margin-block-start: 6px; color: var(--muted); font-size: 14.5px; line-height: 22px; }
.jp-overlay .jp-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.jp-overlay .jp-tags button { padding: 1px 8px; border: 1px solid var(--rule); border-radius: 6px; font-size: 13px; line-height: 20px; }
.jp-overlay .jp-tags button:hover { border-color: var(--ink); }
/* The data description takes the row's first line; the kinds of data follow as tags. */
.jp-overlay .jp-data-note { flex-basis: 100%; }
/* 没登录：后半段和登录遮罩叠在同一格里，高度取两者大的那个；遮罩上沿 56px 渐变（从半透明起，第一行就有点糊，看得出从这里开始锁住），毛玻璃和渐变写在同一个元素上（Chrome 里分开写模糊会失效） */
.jp-overlay .jp-lock { display: grid; }
.jp-overlay .jp-lock > * { grid-area: 1 / 1; min-inline-size: 0; }
.jp-overlay .jp-lock .jp-under { user-select: none; }
.jp-overlay .jp-lock .login-cover { position: relative; inset: auto; z-index: 1; overflow: visible; overscroll-behavior-y: auto; margin-block-start: var(--sample-mid); padding: 64px 0 8px; align-items: flex-start;
  -webkit-mask-image: linear-gradient(to bottom, rgb(0 0 0 / 0.45), #000 56px); mask-image: linear-gradient(to bottom, rgb(0 0 0 / 0.45), #000 56px); }
.jp-overlay .jp-lock .lc-card { margin-block: 0; }
/* Under the data read from the full text: the way to the page that lists every variable. */
.jp-overlay .jp-more { margin-block-start: 10px; font-size: 14px; line-height: 22px; }
.jp-overlay .jp-more a { text-decoration: underline; text-decoration-color: var(--rule); text-underline-offset: 4px; }
.jp-overlay .jp-more a:hover { text-decoration-color: currentColor; }
</style>
