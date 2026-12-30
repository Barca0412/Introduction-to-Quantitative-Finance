<script setup>
// One news story: as a row of the list (kind | summary | sources) or as a card (本周要闻).
// Guests follow source labels to the same preview as the story headline.
import { computed } from 'vue'
import { signedIn,requireLogin } from '../../auth.js'
import { useI18n } from '../../i18n/index.js'
import { newsShortDay } from './newsText.mjs'

// noKind: inside a section that already names the kind (an issue page), show only the date.
// anchor: give the story an id (story-<key>) so other pages can link to it; only on an issue page,
// where each story appears once (/regulation/ links to it).
const props = defineProps({ e: { type: Object, required: true }, card: Boolean, showDate: Boolean, noKind: Boolean, anchor: Boolean })
const { t, code, link } = useI18n()
const SHOWN = 3
const links = computed(() => props.e.links.slice(0, SHOWN))
const sep = computed(() => (code.value === 'zh' ? '、' : ', '))
</script>

<template>
  <article :id="anchor ? `story-${e.key}` : undefined" class="nw-story" :class="[card ? 'is-card' : 'is-row', { 'no-kind': noKind }]" :data-kind="e.kind">
    <p class="nw-story-kind"><template v-if="!noKind"><i aria-hidden="true"></i><span>{{ e.kindName }}</span></template><template v-if="showDate || card"><span class="nw-story-date">{{ newsShortDay(code, e.day) }}</span></template></p>
    <p class="nw-story-text"><a v-if="e.id" :href="link(`/news/item/${e.id}/`)">{{ e.text }}</a><template v-else>{{ e.text }}</template></p>
    <p class="nw-story-src">
      <span class="nw-story-src-label">{{ t('news.sources') }}</span>
      <template v-for="(l, i) in links" :key="l.url"><template v-if="i">{{ sep }}</template><a v-if="signedIn" :href="l.url" :title="l.title" target="_blank" rel="noopener nofollow">{{ l.name }}</a><a v-else-if="e.id" :href="link(`/news/item/${e.id}/`)">{{ l.name }}</a><button v-else type="button" @click="requireLogin('news')">{{ l.name }}</button><small v-if="l.official" class="nw-tag is-official">{{ t('news.official') }}</small><small v-if="l.paywall" class="nw-tag">{{ t('news.paywall') }}</small></template>
      <span v-if="e.sources > SHOWN" class="nw-story-more">{{ t('news.moreSources', { n: e.sources }) }}</span>
      <span v-else-if="card && e.sources > 1" class="nw-story-more">· {{ t('news.reports', { n: e.sources }) }}</span>
    </p>
  </article>
</template>
