<script setup>
// 全景图页面（/atlas/）：一份里程碑数据（data/atlas/milestones.yaml）和一批 2020 年以来的论文
// （data/atlas/map.json），画成四张图。
//   图一 演进图     AtlasFlow     五条路线、时间从下往上
//   图二 业务地图   AtlasChain    业务板块 × 业务环节，格内是论文数和里程碑
//   图三 关系图     AtlasMap      论文和里程碑按内容与引用远近排布、互相连线
//   图四 影响力     AtlasScatter  GitHub 星标数 × 年均被引次数
// 悬停或点一项里程碑，右下角出详情卡片（AtlasCard）；点击后固定，四张图同时标出这一项。
import { computed, ref } from 'vue'
import { withBase } from 'vitepress'
import { data } from '../../atlas.data.js'
import { useI18n } from '../../i18n/index.js'
import { REPOSITORY } from '../radar/sectionData.js'
import AtlasFlow from './AtlasFlow.vue'
import AtlasChain from './AtlasChain.vue'
import AtlasMap from './AtlasMap.vue'
import AtlasScatter from './AtlasScatter.vue'
import AtlasCard from './AtlasCard.vue'
import './atlas.css'

const { t, fmt, code } = useI18n()
const atlas = data.atlas
// Names in the page's language: a few Chinese systems have an English name for the English page.
const entries = computed(() => (atlas?.entries || []).map((entry) => (code.value === 'en' && entry.name_en ? { ...entry, name: entry.name_en } : entry)))
const byId = computed(() => new Map(entries.value.map((entry) => [entry.id, entry])))

const hovered = ref('')
const pinned = ref('')
const active = computed(() => pinned.value || hovered.value)
const shown = computed(() => byId.value.get(active.value) || null)
const pick = (id) => { pinned.value = pinned.value === id ? '' : id }
const papers = data.map ? data.map.points.slice(0, data.map.papers) : []
const image = computed(() => (data.image ? withBase(data.image) : ''))
</script>

<template>
<div class="page atlas">
  <header class="atlas-hero">
    <h1>{{ t('atlas.title') }}</h1>
    <p class="intro">{{ t('atlas.intro') }}</p>
    <template v-if="atlas">
      <p class="meta">{{ t('atlas.meta', { version: atlas.version, n: entries.length, date: fmt.date(atlas.updated) }) }}</p>
      <nav class="atlas-jump" :aria-label="t('atlas.jump')">
        <a href="#flow">{{ t('atlas.flowTitle') }}</a>
        <a v-if="data.map" href="#chain">{{ t('atlas.chainTitle') }}</a>
        <a v-if="data.map" href="#map">{{ t('atlas.mapTitle') }}</a>
        <a href="#scatter">{{ t('atlas.scatterTitle') }}</a>
      </nav>
    </template>
    <p v-else class="meta">{{ t('atlas.empty') }}</p>
  </header>

  <template v-if="atlas">
    <section id="flow" aria-labelledby="flow-title">
      <h2 id="flow-title">{{ t('atlas.flowTitle') }}</h2>
      <p class="lead">{{ t('atlas.flowLead') }}</p>
      <figure class="atlas-fig wide">
        <AtlasFlow :entries="entries" :papers="data.flow || []" :version="atlas.version" :active="active" @hover="hovered = $event" @pick="pick" />
      </figure>
      <p v-if="image" class="atlas-fig-foot"><a :href="image" download>{{ t('atlas.download') }}</a></p>
    </section>

    <section v-if="data.map" id="chain" aria-labelledby="chain-title">
      <h2 id="chain-title">{{ t('atlas.chainTitle') }}</h2>
      <p class="lead">{{ t('atlas.chainLead') }}</p>
      <figure class="atlas-fig wide">
        <AtlasChain :entries="entries" :papers="papers" :active="active" @hover="hovered = $event" @pick="pick" />
      </figure>
    </section>

    <section v-if="data.map" id="map" aria-labelledby="map-title">
      <h2 id="map-title">{{ t('atlas.mapTitle') }}</h2>
      <p class="lead">{{ t('atlas.mapLead') }}</p>
      <figure class="atlas-fig wide">
        <AtlasMap :map="data.map" :by-id="byId" :active="active" @hover="hovered = $event" @pick="pick" />
      </figure>
    </section>

    <section id="scatter" aria-labelledby="scatter-title">
      <h2 id="scatter-title">{{ t('atlas.scatterTitle') }}</h2>
      <p class="lead">{{ t('atlas.scatterLead') }}</p>
      <figure class="atlas-fig">
        <AtlasScatter :entries="entries" :fetched="atlas.fetched" :active="active" @hover="hovered = $event" @pick="pick" />
      </figure>
    </section>

    <section class="atlas-notes">
      <div>
        <h2>{{ t('atlas.criteriaTitle') }}</h2>
        <p>{{ t('atlas.criteriaDef') }}</p>
        <p>{{ t('atlas.criteriaLead') }}</p>
        <ol><li>{{ t('atlas.criteria1') }}</li><li>{{ t('atlas.criteria2') }}</li><li>{{ t('atlas.criteria3') }}</li><li>{{ t('atlas.criteria4') }}</li><li>{{ t('atlas.criteria5') }}</li><li>{{ t('atlas.criteria6') }}</li></ol>
        <p class="quiet">{{ t('atlas.criteriaBasis') }}</p>
        <p>{{ t('atlas.paperLead') }}</p>
        <ol><li>{{ t('atlas.paper1') }}</li><li>{{ t('atlas.paper2') }}</li><li>{{ t('atlas.paper3') }}</li></ol>
        <p class="quiet">{{ t('atlas.paperNote') }}</p>
        <p class="quiet">{{ t('atlas.criteriaNote') }}</p>
        <p class="quiet">{{ t('atlas.criteriaLimit') }}</p>
        <p class="atlas-links">
          <a :href="`${REPOSITORY}/blob/main/data/atlas/milestones.yaml`" target="_blank" rel="noopener">{{ t('atlas.edit') }} ↗</a>
          <a :href="withBase('/atlas-data/atlas.json')" download>{{ t('atlas.data') }}</a>
        </p>
      </div>
      <div>
        <h2>{{ t('atlas.useTitle') }}</h2>
        <p>{{ t('atlas.useLead') }}</p>
        <p class="atlas-cite">{{ t('atlas.citeText', { version: atlas.version }) }}</p>
        <p class="quiet">{{ t('atlas.versions') }}</p>
      </div>
    </section>

    <AtlasCard v-if="shown" :entry="shown" :by-id="byId" :pinned="Boolean(pinned)" @close="pinned = ''" @pick="pinned = $event" />
  </template>
</div>
</template>
