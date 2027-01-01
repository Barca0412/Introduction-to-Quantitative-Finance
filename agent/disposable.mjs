// Throwaway mailboxes (Guerrilla Mail, 10 Minute Mail and the like) are refused when a code is asked
// for: on 2027-01-01 an account made with one was used to probe the site's permissions. The list is
// a public one (agent/disposable-domains.txt says where it comes from and how to refresh it).
import { readFileSync } from 'node:fs'

const FILE = new URL('./disposable-domains.txt', import.meta.url)
let listed = null, failed = null

export function disposableDomains(text = readFileSync(FILE, 'utf8')) {
  return new Set(text.split('\n').map(line => line.trim().toLowerCase()).filter(line => line && !line.startsWith('#')))
}

// The list is a protection, and a protection may not take sign-up down with it: when the file cannot be
// read (on 2027-01-01 a package was built without it) every address passes, and the account service says so.
function loaded(read) {
  if (!listed) {
    try { listed = read(); failed = listed.size ? null : 'the list is empty' } catch (error) { listed = new Set(); failed = error?.code || error?.message || 'unreadable' }
    if (failed) console.error('throwaway-mailbox list not in use (' + failed + '): every address passes until it is back')
  }
  return listed
}

/** Why the list is not in use, or null when it is. `read` is for tests. */
export function disposableListProblem(read = disposableDomains) { loaded(read); return failed }
/** For tests: forget what was loaded. */
export function forgetDisposableList() { listed = null; failed = null }

/** Whether the address is at a listed domain or under one (mail.guerrillamail.com). */
export function isDisposable(email, domains = loaded(disposableDomains)) {
  const labels = String(email || '').toLowerCase().split('@').pop().replace(/\.$/, '').split('.')
  for (let i = 0; i < labels.length - 1; i++) if (domains.has(labels.slice(i).join('.'))) return true
  return false
}
