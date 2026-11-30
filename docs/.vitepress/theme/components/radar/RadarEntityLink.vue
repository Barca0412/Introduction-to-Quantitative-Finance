<script setup>
import { computed } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { entityUrl } from './sectionData.js'
const props = defineProps({ kind: { type: String, default: 'institution' }, item: { type: Object, required: true } })
const { code } = useI18n()
const href = computed(() => entityUrl(props.kind, props.item.page, code.value))
// Chinese pages show the data's own name; other languages the English name when there is one.
const name = computed(() => (code.value !== 'zh' && props.item.name_en) || props.item.name)
</script>
<!-- These query-driven detail pages must reload when only ?id changes. VitePress 1.x
     keeps route.path unchanged in that case; an explicit target preserves native navigation. -->
<template><a v-if="href" :href="href" target="_self">{{ name }}</a><span v-else>{{ name }}</span></template>
