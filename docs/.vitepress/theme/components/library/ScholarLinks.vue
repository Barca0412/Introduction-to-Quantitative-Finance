<script setup>
import { computed } from 'vue'
import { useI18n } from '../../i18n/index.js'
import { requireLogin, signedIn } from '../../auth.js'

const props = defineProps({ person: { type: Object, required: true } })
const { t } = useI18n()
const links = computed(() => [
  [props.person.home, t('resources.slHome')],
  [props.person.field !== 'cs' && props.person.url, t('resources.slProfile')],
].filter(([url]) => url))
</script>

<template>
  <template v-for="[url, label] in links" :key="label">
    <a v-if="signedIn" :href="url" target="_blank" rel="noopener">{{ label }}</a>
    <button v-else type="button" aria-haspopup="dialog" @click="requireLogin('scholar')">{{ label }}</button>
  </template>
</template>

<style scoped>
a, button { color: var(--muted); font: inherit; text-decoration: underline; text-decoration-color: var(--control); text-underline-offset: 3px; }
a:hover, button:hover { color: var(--ink); text-decoration-color: currentColor; }
</style>
