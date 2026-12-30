<script setup>
// One scholar's papers, as opened from a card in 学者名录 (ScholarDirectory): the header (name,
// institution, links, counts), the switch between all papers and the finance (or AI × finance) ones,
// and the list, eight at first. The papers are fetched by the directory and passed in.
import { computed, ref, watch } from 'vue'
import ScholarLinks from './ScholarLinks.vue'
import { auth, signedIn } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import { orgLabel } from '../../orgNames.mjs'

import LoginCover from '../auth/LoginCover.vue'

const locked = computed(() => auth.ready && !signedIn.value)
const props = defineProps({
  person: { type: Object, required: true },
  works: { type: Array, default: null },
  failed: { type: Boolean, default: false },
  cs: { type: Boolean, default: false },
  programs: { type: Array, default: () => [] },
  heading: { type: String, default: 'h2' },
})
const emit = defineEmits(['retry', 'close'])
const { t, isZh } = useI18n()

const only = ref(false)
const all = ref(false)
const SHOWN = 8
watch(() => props.person.id, () => { only.value = false; all.value = false })

const mark = (w) => (props.cs ? w.x : w.f)
const list = computed(() => (props.works || []).filter((w) => !only.value || mark(w)))
const visible = computed(() => (all.value ? list.value : list.value.slice(0, SHOWN)))
const rest = computed(() => (all.value ? 0 : Math.max(0, list.value.length - SHOWN)))
const authors = (a) => (a.length > 5 ? `${a.slice(0, 5).join(', ')}${isZh.value ? ' 等' : ' et al.'}` : a.join(', '))
// AFA 2027 from 'afa-2027'.
const meetingName = (m) => m.replace(/-(\d{4})$/, ' $1').toUpperCase()
</script>

<template>
  <div class="sw">
    <header class="sw-head">
      <div>
        <component :is="heading" class="sw-name"><span lang="en">{{ person.name }}</span><span v-if="person.zh" class="sw-zh">{{ person.zh }}</span></component>
        <p class="sw-org">{{ orgLabel(person.org, isZh) }}</p>
        <p v-if="programs.length" class="sw-progs"><span v-for="x in programs" :key="x">{{ x }}</span></p>
      </div>
      <button type="button" class="sw-close" :aria-label="t('resources.slClosePanel')" @click="emit('close')">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
      </button>
    </header>
    <p class="sw-links">
      <span class="sw-count">{{ t(cs ? 'resources.slCountCs' : 'resources.slCount', { nf: cs ? person.nx : person.nf, n: person.n }) }}</span>
      <ScholarLinks :person="person" />
    </p>

    <p v-if="failed" class="rc-note">{{ t('resources.slWorksFailed') }} <button type="button" class="rc-more" @click="emit('retry')">↻</button></p>
    <p v-else-if="!works" class="rc-note">{{ t('resources.slWorksLoading') }}</p>
    <div v-else :class="{ 'sw-lock': locked }">
      <div class="sw-papers" :inert="locked || undefined">
        <div class="rc-seg sw-filter" role="group">
          <button type="button" :aria-pressed="!only" @click="only = false">{{ t('resources.slAllWorks') }} {{ works.length }}</button>
          <button type="button" :aria-pressed="only" @click="only = true">{{ cs ? t('resources.slTagCross') : t('resources.slFinanceOnly') }} {{ cs ? person.nx : person.nf }}</button>
        </div>
        <ol class="sw-list">
          <li v-for="w in visible" :key="w.id" class="rc-row ol-row sw-work">
            <span class="rc-date">{{ w.d }}</span>
            <div class="rc-body">
              <div class="ol-tags">
                <b>{{ t(`resources.slSrc_${w.k}`) }}</b>
                <span v-if="w.x" class="ol-ai">{{ t('resources.slTagCross') }}</span>
                <span v-else-if="w.f">{{ t('resources.slTagFinance') }}</span>
              </div>
              <a class="rc-title" :href="w.u" target="_blank" rel="noopener" lang="en">{{ w.t }}</a>
              <p class="rc-meta">
                <span lang="en">{{ authors(w.a) }}</span>
                <a v-for="m in w.m || []" :key="m.m" class="ol-session" :href="m.u" target="_blank" rel="noopener">{{ t('resources.slMeeting') }} {{ meetingName(m.m) }}</a>
                <a v-for="(v, i) in w.v || []" :key="i" class="ol-session" :href="v.u" target="_blank" rel="noopener">{{ t('resources.slVersion') }}</a>
              </p>
            </div>
          </li>
        </ol>
        <button v-if="rest" type="button" class="rc-more" @click="all = true">{{ t('resources.slMoreWorks', { n: rest }) }}</button>
      </div>
      <LoginCover v-if="locked" :title="t('auth.scholarTitle')" :lead="t('auth.scholarLead', { n: works.length })" />
    </div>
  </div>
</template>

<style scoped>
.sw-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.sw-name { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; font-size: 1.25rem; font-weight: 600; line-height: 1.3; color: var(--ink); }
.sw-zh { font-size: 1rem; font-weight: 500; color: var(--muted); }
.sw-org { margin-block-start: 4px; color: var(--muted); font-size: 0.875rem; }
.sw-progs { display: flex; flex-wrap: wrap; gap: 6px; margin-block-start: 8px; }
.sw-progs span { padding: 2px 8px; border-radius: 6px; background: var(--surface); font-size: 0.75rem; color: var(--ink); }
.sw-close { flex: none; display: grid; place-items: center; inline-size: 32px; block-size: 32px; border-radius: 8px; color: var(--muted); transition: background-color 100ms ease-out; }
.sw-close:hover { background: var(--surface); color: var(--ink); }
.sw-close svg { inline-size: 14px; block-size: 14px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; border-radius: 0; }
.sw-links { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 16px; margin-block-start: 12px; font-size: 0.8125rem; }
.sw-count { color: var(--ink); font-variant-numeric: tabular-nums; }
.sw-lock { display: grid; margin-block-start: 12px; }
.sw-lock > * { grid-area: 1 / 1; min-inline-size: 0; }
.sw-lock .sw-papers {
  overflow: clip; max-block-size: 560px; user-select: none;
  filter: blur(3.5px);
  mask-image: linear-gradient(to bottom, transparent, #0009 40px, #0002 22%, #0001 65%, transparent),
              linear-gradient(to right, transparent, #000 28px, #000 calc(100% - 28px), transparent);
  mask-composite: intersect;
}
.sw-lock :deep(.login-cover) {
  position: relative; inset: auto; overflow: visible; overscroll-behavior-y: auto;
  padding: 60px 0 32px; align-items: flex-start;
  background: transparent; backdrop-filter: none; -webkit-backdrop-filter: none;
}
.sw-lock :deep(.lc-card) { margin-block: 0; }
.sw-filter { margin-block: 14px 4px; }
.sw-work { padding-inline: 0; }
.sw-work:hover { background: transparent; }
.sw-work:last-child { border-block-end: 0; }
</style>
