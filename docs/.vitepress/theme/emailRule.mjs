// The one rule for an email address the site accepts (12-30): the login box, the subscribe box and the
// account service (agent/account.mjs keeps a copy, checked equal by scripts/site/test/email-rule.test.mjs)
// all use it, and it is the same as the subscription service's EMAIL_RE (subscribe_server.py).
// Letters, digits and . _ % + - only: mail servers refuse an address with other characters
// ("501 Bad address syntax", 12-30), and the reader was then told the sign-in service was down.
export const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/

/** An address as typed, with what an input method slips in put right: full-width letters, digits and ＠
 *  become plain ones (NFKC), 。 becomes a dot, spaces and invisible characters go; then in lower case.
 *  The page puts the result back into the box, so the reader sees what will be used. */
export function tidyEmail(value) {
  return String(value ?? '').normalize('NFKC').replace(/[。｡]/g, '.')
    .replace(/[\s\u00AD\u200B-\u200F\u2060\uFEFF]/g, '').toLowerCase()
}

/** Whether a tidied address can be used. */
export const emailOk = (email) => email.length <= 254 && EMAIL.test(email)
