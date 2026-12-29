import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EMAIL, tidyEmail, emailOk } from '../../../docs/.vitepress/theme/emailRule.mjs'

const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8')

test('an address typed with an input method is put right before it is checked', () => {
  assert.equal(tidyEmail('１８２５＠ｑｑ．ｃｏｍ'), '1825@qq.com')
  assert.equal(tidyEmail('reader@qq。com'), 'reader@qq.com')
  assert.equal(tidyEmail(' Read Er@\u200bQQ.com\u3000'), 'reader@qq.com')
  assert.equal(tidyEmail(undefined), '')
  for (const good of ['1825534465@qq.com', 'a.b+c@mail.example.edu.cn', 'x_y%z-w@163.com']) assert.ok(emailOk(tidyEmail(good)), good)
  for (const bad of ['', 'a@b', 'a,b@qq.com', '读者@qq.com', 'reader@qq', 'reader@qq.c0m', 'a@@qq.com', 'x'.repeat(250) + '@qq.com'])
    assert.ok(!emailOk(tidyEmail(bad)), bad)
})

test('the login box, the subscribe box, the account service and the subscription service use the one rule', () => {
  for (const file of ['docs/.vitepress/theme/components/auth/LoginForm.vue', 'docs/.vitepress/theme/components/SubscribeCard.vue']) {
    const source = read(file)
    assert.match(source, /tidyEmail\(email\.value\)/, file)
    assert.doesNotMatch(source, /\[\^\\s@\]\+@/, file + ' still has its own looser check')
  }
  const account = read('agent/account.mjs').match(/^const EMAIL = \/(.+)\/$/m)
  assert.ok(account, 'account.mjs keeps its copy of the rule')
  assert.equal(account[1], EMAIL.source)
  const python = read('scripts/site/subscribe/subscribe_server.py').match(/^EMAIL_RE = re\.compile\(r"(.+)"\)$/m)
  // the same set of addresses: the Python spelling escapes the hyphen
  assert.equal(python[1].replaceAll('\\-', '-'), EMAIL.source)
})

test('a refused address has its own words in both languages, on the login box and the subscribe box', async () => {
  const auth = read('docs/.vitepress/theme/auth.js')
  assert.match(auth, /email_rejected: 'emailRejected'/)
  assert.equal((read('docs/.vitepress/theme/i18n/messages/auth.mjs').match(/emailRejected: /g) || []).length, 2)
  assert.equal((read('docs/.vitepress/theme/i18n/messages/subscribe.mjs').match(/mailRejected: /g) || []).length, 2)
  assert.match(read('docs/.vitepress/theme/components/SubscribeCard.vue'), /'mail-rejected': 'subscribe\.mailRejected'/)
})
