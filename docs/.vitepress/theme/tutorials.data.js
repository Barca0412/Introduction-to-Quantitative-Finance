// Build-time index of all lectures under docs/tutorials/<nn-slug>/index.md.
// Pages read it to list lectures, show lecture metadata, and show
// "practised in these lectures" backlinks on knowledge-base pages.
import { createContentLoader } from 'vitepress'
import { normalizePath } from './paths.js'

const asList = (value) => (Array.isArray(value) ? value : value ? [value] : [])

export default createContentLoader('tutorials/*/index.md', {
  includeSrc: true,
  transform(pages) {
    return pages
      .filter((page) => page.frontmatter.tutorial && !page.frontmatter.tutorial.draft)
      .map((page) => {
        const t = page.frontmatter.tutorial
        return {
          url: page.url,
          slug: page.url.replace(/^\/tutorials\//, '').replace(/\/$/, ''),
          title: page.frontmatter.title || page.url,
          description: page.frontmatter.description || '',
          // Optional English title and description for English pages (lectureView in paths.js).
          title_en: t.title_en || '',
          description_en: t.description_en || '',
          order: Number(t.order ?? 999),
          level: t.level || '',
          duration: t.duration || '',
          prerequisites: asList(t.prerequisites).join('、'),
          data: asList(t.data).join('、'),
          // English versions for English pages (lectureView); empty until written.
          prerequisites_en: asList(t.prerequisites_en).join(', '),
          data_en: asList(t.data_en).join(', '),
          author: t.author || '',
          steps: [...(page.src || '').matchAll(/^## (.+)$/gm)].map(m => m[1].replace(/\*\*/g, '')),
          wiki: asList(t.wiki).map(normalizePath),
          reports: asList(t.reports),
          papers: asList(t.papers),
        }
      })
      .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug))
  },
})
