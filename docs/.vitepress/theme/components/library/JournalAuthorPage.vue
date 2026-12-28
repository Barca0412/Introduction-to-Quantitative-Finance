<script setup>
// One author of the Chinese journals' papers on a page of their own (/library/author/<id>/,
// /en/library/author/<id>/): the name, where the papers say the author works, the papers (each a
// link to its page on the site), the journals, the fields and methods of those papers and the
// co-authors. Everything comes from the route params written at build time
// (scripts/site/author_pages.mjs), so the page is complete without JavaScript.
// Who counts as one person is decided in scripts/journals/authors.py; the page says so in its note.
// Layout and styles are those of the paper page (papers/paperPage.css).
import { SECTIONS } from '../../sections.mjs'
import { computed, ref } from 'vue'
import LoginCut from '../auth/LoginCut.vue'
import { beforeElement } from '../auth/cut.mjs'
import { auth, signedIn } from '../../auth.js'
import { useData, withBase } from 'vitepress'
import { useI18n } from '../../i18n/index.js'
import { journalSitePath } from './journalPaper.mjs'
import { authorSitePath } from './journalAuthor.mjs'

const { params } = useData()
const root = ref(null)
const details = ref(null)
const locked = computed(() => auth.ready && !signedIn.value)
const cut = () => beforeElement(root.value, details.value?.querySelector('.pp-section'))
const { t, link, code, isZh } = useI18n()
const author = computed(() => params.value?.journalAuthor || null)
const list = computed(() => link('/library/papers'))
const researchHref = SECTIONS.find((x) => x.id === 'research').href
const zhText = (text) => /[㐀-鿿]/.test(text)
const sep = computed(() => (isZh.value ? '、' : ', '))
const paperHref = (slug) => withBase(journalSitePath(slug, code.value))
const authorHref = (id) => withBase(authorSitePath(id, code.value))
const lead = computed(() => {
  const a = author.value
  return a ? t('resources.jaLead', { n: a.papers.length, from: a.from, to: a.to, abroad: a.abroad.length, journals: a.homeJournals }) : ''
})
// Co-authors, those written with most often first (the order authors.json gives).
const partners = computed(() => author.value?.partners || [])
const groups = computed(() => {
  const a = author.value
  if (!a) return []
  return [{ id: 'ja-papers-h', title: t('resources.jaPapers'), rows: a.papers, note: '' }, { id: 'ja-abroad-h', title: t('resources.jaAbroad'), rows: a.abroad, note: t('resources.jaAbroadNote') }].filter((g) => g.rows.length)
})
</script>

<template>
  <article v-if="author" ref="root" class="page paper-page author-page" :data-locale="code">
    <nav class="pp-crumbs" :aria-label="t('resources.jpCrumbsLabel')"><a :href="link(researchHref)">{{ t('site.navResearch') }}</a><span class="pp-sep" aria-hidden="true">›</span><a :href="list">{{ t('site.secJournal') }}</a></nav>
    <p class="pp-meta">{{ t('resources.jaKicker') }}</p>
    <h1 class="pp-title" :lang="zhText(author.name) ? 'zh' : 'en'">{{ author.name }}<span v-if="author.other" class="ja-other" :lang="zhText(author.other) ? 'zh' : 'en'">{{ author.other }}</span></h1>
    <ul v-if="author.orgs.length" class="ja-orgs" :aria-label="t('resources.jaOrgs')">
      <li v-for="org in author.orgs" :key="org.university"><span>{{ org.name }}</span><small>{{ t('resources.jaYears', { from: org.from, to: org.to }) }}</small></li>
    </ul>
    <p class="ja-lead">{{ lead }}</p>

    <LoginCut :target="root" :cut="cut" :title="t('auth.cutAuthorTitle')" :lead="t('auth.cutJournalAuthorLead')" />
    <div ref="details" class="ja-grid" :inert="locked || undefined">
      <div class="ja-main">
        <section v-for="group in groups" :key="group.id" class="pp-section" :aria-labelledby="group.id">
          <h2 :id="group.id">{{ group.title }}<span class="ja-n">{{ group.rows.length }}</span></h2>
          <ul class="pp-similar">
            <li v-for="paper in group.rows" :key="paper.slug">
              <a :href="paperHref(paper.slug)"><span class="pp-similar-title" :lang="zhText(paper.title) ? 'zh' : 'en'">{{ paper.title }}</span><small>{{ paper.journal }} · {{ paper.date }}<template v-if="paper.with.length"> · {{ t('resources.jaWith') }}{{ paper.with.join(sep) }}</template></small></a>
            </li>
          </ul>
          <p v-if="group.note" class="pp-gen">{{ group.note }}</p>
        </section>
        <section v-if="partners.length" class="pp-section" aria-labelledby="ja-partners-h">
          <h2 id="ja-partners-h">{{ t('resources.jaPartners') }}<span class="ja-n">{{ partners.length }}</span></h2>
          <ul class="ja-people"><li v-for="person in partners" :key="person.name"><a v-if="person.page" :href="authorHref(person.page)" :title="t('resources.jaLink', { name: person.name })">{{ person.name }}</a><span v-else>{{ person.name }}</span><small v-if="person.n > 1" class="num">{{ t('resources.jaCount', { n: person.n }) }}</small></li></ul>
        </section>
      </div>

      <aside class="ja-side">
        <section class="pp-section" aria-labelledby="ja-orgs-h">
          <h2 id="ja-orgs-h">{{ t('resources.jaJournals') }}</h2>
          <ul class="ja-rank"><li v-for="j in author.journals" :key="j.id"><a :href="`${list}?inst=${j.id}`" :title="t('resources.jpJournalLink', { name: j.name })">{{ j.name }}</a><span class="num">{{ j.n }}</span></li></ul>
        </section>
        <section v-for="facet in author.facets" :key="facet.key" class="pp-section" :aria-labelledby="`ja-facet-${facet.key}`">
          <h2 :id="`ja-facet-${facet.key}`">{{ t(`resources.jaFacet_${facet.key}`) }}</h2>
          <ul class="ja-rank"><li v-for="value in facet.values.slice(0, 8)" :key="value.id"><a :href="`${list}?${facet.param}=${value.id}`" :title="t('resources.jaFilterBy', { name: value.name })">{{ value.name }}</a><span class="num">{{ value.n }}</span></li></ul>
        </section>
      </aside>
    </div>

    <p class="pp-note">{{ t('resources.jaNote') }}</p>
  </article>
</template>

<style scoped src="../papers/paperPage.css"></style>
<style scoped>
.ja-other { margin-inline-start: 14px; font-family: var(--font-ui); font-size: 17px; font-weight: 400; letter-spacing: 0; color: var(--muted); }
/* Where the papers say the author works: the latest first, the years after each. */
.ja-orgs { display: flex; flex-wrap: wrap; gap: 4px 28px; margin-block-start: 12px !important; }
.ja-orgs li { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px; font-size: 15px; line-height: 24px; }
.ja-orgs small { color: var(--muted); font-size: 13.5px; font-variant-numeric: tabular-nums; }
.ja-lead { margin-block-start: 20px !important; padding: 16px 20px; border-radius: 8px; background: var(--surface); font-size: 15.5px; line-height: 26px; }
/* Papers on the left, the counts beside them; one column on a narrow screen. */
.ja-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(220px, 280px); column-gap: 56px; align-items: start; }
.ja-n { margin-inline-start: 8px; color: var(--muted); font-weight: 400; font-variant-numeric: tabular-nums; }
.ja-rank { display: grid; }
.ja-rank li { display: flex; align-items: baseline; justify-content: space-between; column-gap: 16px; padding-block: 5px; font-size: 14.5px; line-height: 23px; }
.ja-rank li + li { border-block-start: 1px solid var(--rule); }
.ja-rank .num { color: var(--muted); font-size: 13.5px; font-variant-numeric: tabular-nums; }
/* Co-authors under the papers: names in a row that wraps, the number of joint papers after a name when more than one. */
.ja-people { display: flex; flex-wrap: wrap; gap: 6px 22px; font-size: 14.5px; line-height: 23px; }
.ja-people li { display: inline-flex; align-items: baseline; column-gap: 6px; }
.ja-people small { color: var(--muted); font-size: 13px; }
.ja-rank a { text-decoration-color: transparent; }
.ja-rank a:hover { text-decoration-color: currentColor; }
@media (max-width: 860px) {
  .ja-grid { grid-template-columns: minmax(0, 1fr); }
  .ja-other { display: block; margin-inline-start: 0; margin-block-start: 4px; }
}
</style>
