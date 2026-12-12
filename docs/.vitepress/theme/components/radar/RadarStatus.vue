<script setup>
// "每天自动更新 · 上次更新 … · 最新论文 …" from the build-time snapshot, so it is in the HTML
// itself (radarStatus.mjs says which times it uses and why). It does not change after the
// page loads: the site is rebuilt after every radar run.
import { computed } from 'vue'
import { data as snapshot } from '../../radarSnapshot.data.js'
import { useI18n } from '../../i18n/index.js'
import { statusParts } from './radarStatus.mjs'
const { code } = useI18n()
const parts = computed(() => statusParts(snapshot, code.value))
</script>

<template>
  <p v-if="parts.length" class="radar-status"><i aria-hidden="true"></i><span><template v-for="(part, k) in parts" :key="k"><template v-if="k"> · </template><time v-if="part.datetime" :datetime="part.datetime">{{ part.text }}</time><template v-else>{{ part.text }}</template></template></span></p>
</template>

<style scoped>
.radar-status { display: flex; align-items: baseline; gap: 8px; margin-block-start: 12px; color: var(--muted); font-size: var(--step-small); line-height: 1.6; }
.radar-status i { inline-size: 7px; block-size: 7px; border-radius: 50%; background: var(--accent); border: 1.5px solid var(--ink); flex: none; transform: translateY(-1px); }
time { white-space: nowrap; }
</style>
