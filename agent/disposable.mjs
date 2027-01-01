// Throwaway mailboxes (Guerrilla Mail, 10 Minute Mail and the like) are refused when a code is asked
// for: on 2027-01-01 an account made with one was used to probe the site's permissions. The list is
// a public one (agent/disposable-domains.txt says where it comes from and how to refresh it).
import { readFileSync } from 'node:fs'

const FILE = new URL('./disposable-domains.txt', import.meta.url)
let listed = null

export function disposableDomains(text = readFileSync(FILE, 'utf8')) {
  return new Set(text.split('\n').map(line => line.trim().toLowerCase()).filter(line => line && !line.startsWith('#')))
}

/** Whether the address is at a listed domain or under one (mail.guerrillamail.com). */
export function isDisposable(email, domains = (listed ||= disposableDomains())) {
  const labels = String(email || '').toLowerCase().split('@').pop().replace(/\.$/, '').split('.')
  for (let i = 0; i < labels.length - 1; i++) if (domains.has(labels.slice(i).join('.'))) return true
  return false
}
