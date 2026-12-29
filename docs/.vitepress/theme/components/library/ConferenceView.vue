<script setup>
// 研报库 → 金融学会议: the dashboards (conferences.data.js, built into this component's own chunk)
// and the paper list, fetched from /library-data/conferences.json (written by gen_library.mjs) the
// first time the list is shown.
import { onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { data as boards } from '../../conferences.data.js'
import { useI18n } from '../../i18n/index.js'
import { trackLoadError } from '../../analytics.js'
import ConferenceDashboard from './ConferenceDashboard.vue'
import OverseasLatest from './OverseasLatest.vue'

const props = defineProps({ mode: { type: String, default: 'board' } })
const { t } = useI18n()
const list = ref(null)
const failed = ref(false)

async function loadList() {
  if (list.value || failed.value) return
  try {
    const r = await fetch(withBase('/library-data/conferences.json'))
    if (!r.ok) throw new Error(String(r.status))
    const data = await r.json()
    list.value = { sources: (data.sources || []).filter((s) => s.count), items: data.items || [] }
  } catch {
    failed.value = true
    trackLoadError('conference')
  }
}
onMounted(() => { if (props.mode === 'list' || !boards) loadList() })
watch(() => props.mode, (m) => { if (m === 'list') loadList() })
</script>

<template>
  <ConferenceDashboard v-if="boards && mode === 'board'" :data="boards" />
  <template v-else>
    <OverseasLatest v-if="list && list.items.length" :research="list" kind="conferences" />
    <p v-else class="cd-note">{{ failed ? t('resources.cfListFailed') : t('resources.cfListLoading') }}</p>
  </template>
</template>
