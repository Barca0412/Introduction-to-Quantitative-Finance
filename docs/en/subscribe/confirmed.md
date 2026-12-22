---
layout: page
sidebar: false
head:
  - - meta
    - name: robots
      content: noindex
title: You're subscribed
description: Each week, a selection of AI × finance news from around the world will arrive in your inbox. Every email has an unsubscribe link at the bottom, so you can stop at any time.
---

<script setup>
import { onMounted } from 'vue'
import { markSubscribed } from '../../.vitepress/theme/subscribe.js'
import { track } from '../../.vitepress/theme/analytics.js'
onMounted(() => { markSubscribed(); track('subscribe-confirmed') })
</script>

<SiteArticle>

## What happens next

- Each week you get a selection of the week's big stories, industry news, regulation and policy, and new research from top conferences, journals and leading institutions. Every item has a short summary in the language you chose (English or Chinese) and a link to the original.
- If you see AI × finance news worth sharing, reply to any digest email to suggest it. We may include it in the next issue, with your name.
- If you find it useful, star us on [GitHub](https://github.com/Barca0412/Introduction-to-Quantitative-Finance).

While you wait for the first email, [read the latest issue](/en/news/) or take a look at recent papers in the [AI × Finance Paper Radar](/en/arxiv/).

</SiteArticle>
