// All message tables, merged into { <code>: { '<area>.<key>': value } }.
// One file per area, so different parts of the site can be translated separately.
import site from './site.mjs'
import home from './home.mjs'
import subscribe from './subscribe.mjs'
import tutorials from './tutorials.mjs'
import resources from './resources.mjs'
import radar from './radar.mjs'
import papers from './papers.mjs'
import overview from './overview.mjs'
import trends from './trends.mjs'
import people from './people.mjs'
import radarAbout from './radarAbout.mjs'
import paperPage from './paperPage.mjs'
import paperArchive from './paperArchive.mjs'
import news from './news.mjs'
import agent from './agent.mjs'
import atlas from './atlas.mjs'
import topicPage from './topicPage.mjs'
import libPaper from './libPaper.mjs'
import events from './events.mjs'
import regulation from './regulation.mjs'
import capital from './capital.mjs'
import sections from './sections.mjs'
import auth from './auth.mjs'
import paperStudy from './paperStudy.mjs'

export const AREAS = { site, home, subscribe, tutorials, resources, radar, papers, overview, trends, people, radarAbout, paperPage, paperArchive, news, agent, atlas, topicPage, libPaper, events, regulation, capital, sections, auth, paperStudy }

export const MESSAGES = {}
for (const [area, table] of Object.entries(AREAS)) {
  for (const [code, entries] of Object.entries(table)) {
    MESSAGES[code] ||= {}
    for (const [key, value] of Object.entries(entries)) MESSAGES[code][`${area}.${key}`] = value
  }
}
