// The new MCP service is held back for the first days after launch (12-29: this launch is the sign-in
// system). Everything that belongs to it, choosing research skills, the points balance, connected clients,
// is replaced by one "待上线" block with a countdown (SkillsSoon.vue) while the switch is on.
//
//   VITE_SKILLS_SOON=1          on; anything else (or unset) leaves the pages as they are
//   VITE_SKILLS_LIVE_AT=<ISO>   when the countdown ends; unset: three days after this build
//
// The countdown ending opens nothing: the text changes to "即将上线" until a build without the switch.
//
//   import { mcpSoon } from '.../auth/skillsSoon.mjs'
//   <SkillsSoon v-if="mcpSoon" />  <YourSkillPicker v-else />
// `skillsSoon` / `skillsLiveAt` are the same values under the names of the switch.
const env = import.meta.env || {}
const DAY = 86400000
export const skillsSoon = ['1', 'true'].includes(String(env.VITE_SKILLS_SOON || '').toLowerCase())
const built = typeof __SITE_BUILT_AT__ === 'string' ? Date.parse(__SITE_BUILT_AT__) : NaN
/** The moment the countdown runs to, in milliseconds. */
export const skillsLiveAt = Date.parse(env.VITE_SKILLS_LIVE_AT || '') || (Number.isFinite(built) ? built : Date.now()) + 3 * DAY

export const mcpSoon = skillsSoon
export const mcpLiveAt = skillsLiveAt

/** Whole days, hours and minutes left (the minute rounded up, so the last minute reads 1), or null once the time has come. */
export function countdownParts(target, now) {
  const minutes = Math.ceil((target - now) / 60000)
  if (!(minutes > 0)) return null
  return { days: Math.floor(minutes / 1440), hours: Math.floor(minutes % 1440 / 60), minutes: minutes % 60 }
}
