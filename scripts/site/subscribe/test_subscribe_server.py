"""Tests: python3 -m unittest scripts/site/subscribe/test_subscribe_server.py (binds 127.0.0.1)."""
import email
import email.policy
import html
import json
import smtplib
from contextlib import redirect_stdout
import sqlite3
import io
import re
import time
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import subscribe_server as ss  # noqa: E402


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


class FakeFeishu:
    """A local stand-in for the Feishu webhook that records what was posted."""

    def __init__(self):
        self.posts = []
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                outer.posts.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
                body = b'{"code":0}'
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/hook"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def texts(self, n, timeout=3):
        end = time.time() + timeout
        while len(self.posts) < n and time.time() < end:
            time.sleep(0.02)
        return [p["content"]["text"] for p in self.posts]

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class FlowTest(unittest.TestCase):
    MODE = "outbox"
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        self.cfg = ss.load_config(None)
        self.feishu = FakeFeishu()
        self.cfg.update(DB_PATH=str(d / "s.db"), OUTBOX=str(d / "outbox.txt"), SITE_URL="https://site.test", SEND_PAUSE="0",
                        DOMAINS="asset-pricing,trading,credit-banking", MAIL_MODE=self.MODE, FEISHU_WEBHOOK=self.feishu.url)
        self.store = ss.Store(self.cfg["DB_PATH"])
        handler = ss.make_handler(self.store, ss.Mailer(self.cfg), self.cfg, ss.RateLimiter(3, 3600), ss.Feishu(self.cfg))
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.feishu.close()
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def post(self, path, body, origin=None):
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode(), method="POST",
                                     headers={"Content-Type": "application/json", **({"Origin": origin} if origin else {})})
        try:
            with OPENER.open(req) as r:
                return r.status, json.loads(r.read()), dict(r.headers)
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}"), dict(e.headers)

    def get(self, path):
        try:
            with OPENER.open(self.base + path) as r:
                return r.status, r.headers.get("Location")
        except urllib.error.HTTPError as e:
            return e.code, e.headers.get("Location")

    def get_json(self, path, origin=None):
        req = urllib.request.Request(self.base + path, headers={"Origin": origin} if origin else {})
        try:
            with OPENER.open(req) as r:
                return r.status, json.loads(r.read()), dict(r.headers)
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}"), dict(e.headers)

    def outbox_tokens(self):
        text = Path(self.cfg["OUTBOX"]).read_text(encoding="utf-8") if Path(self.cfg["OUTBOX"]).exists() else ""
        return re.findall(r"/api/subscribe/confirm\?t=([\w\-]+)", text)

    def outbox_mails(self):
        """The mails of this test as parsed messages, oldest first (outbox mode saves each as an .eml file)."""
        files = sorted(Path(self.cfg["OUTBOX"] + ".d").glob("*.eml"))
        return [email.message_from_bytes(f.read_bytes(), policy=email.policy.default) for f in files]

    def age_confirm_mail(self, address, days):
        """Pretend the confirm mail to `address` went out `days` ago."""
        sent = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")
        self.store.db.execute("UPDATE subscribers SET confirm_sent_at=? WHERE email=?", (sent, address))

    def test_double_opt_in_then_unsubscribe(self):
        code, body, headers = self.post("/api/subscribe/", {"email": " Reader@Example.com ", "domains": ["trading"]},
                                        origin="https://barca0412.github.io")
        body.pop("watch")
        self.assertEqual((code, body), (200, {"ok": True}))
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "https://barca0412.github.io")
        self.assertEqual(self.store.subscribed(), [])  # pending until confirmed
        tokens = self.outbox_tokens()
        self.assertEqual(len(tokens), 1)
        self.assertEqual(self.get(f"/api/subscribe/confirm?t={tokens[0]}"), (303, "https://site.test/subscribe/confirmed"))
        subs = self.store.subscribed()
        self.assertEqual([(s["email"], s["domains"]) for s in subs], [("reader@example.com", ["d:trading"])])
        # confirm link works once
        self.assertEqual(self.get(f"/api/subscribe/confirm?t={tokens[0]}")[1], "https://site.test/subscribe/invalid")
        # topics can be changed with the unsubscribe token from the digest
        code, body, _ = self.post("/api/subscribe/domains", {"t": subs[0]["unsub_token"], "domains": ["asset-pricing"]})
        self.assertTrue(body["ok"])
        self.assertEqual(self.get(f"/api/subscribe/unsubscribe?t={subs[0]['unsub_token']}")[1],
                         f"https://site.test/subscribe/unsubscribed#t={subs[0]['unsub_token']}")
        self.assertEqual(self.store.subscribed(), [])
        self.assertEqual(self.store.counts(), {"unsubscribed": 1})
        self.assertEqual(self.feishu.texts(2), ["新订阅：reader@example.com｜关心：交易与执行（整行）｜周报语言：中文｜现有 1 人", "退订：reader@example.com｜现有 0 人"])

    def test_an_english_reader_gets_english_mails_and_english_pages(self):
        self.post("/api/subscribe/", {"email": "en@example.com", "domains": ["trading"], "lang": "en", "page": "en"})
        mail = self.outbox_mails()[-1]
        self.assertEqual(mail["Subject"], "Please confirm your subscription: AI × Finance Weekly")
        self.assertIn("AI + Finance Open Platform", mail["From"])
        body = mail.get_body(("plain",)).get_content()
        self.assertIn("You chose: Trading (all tasks).", body)
        self.assertIn("https://site.test/en/news/", body)
        self.assertIn("&l=en", body)  # the link knows the language even when it no longer works
        self.assertNotRegex(body, r"[\u4e00-\u9fff]")  # not a word of Chinese
        row = self.store.db.execute("SELECT lang, page_lang FROM subscribers WHERE email='en@example.com'").fetchone()
        self.assertEqual(tuple(row), ("en", "en"))
        token = self.outbox_tokens()[-1]
        self.assertEqual(self.get(f"/api/subscribe/confirm?t={token}&l=en"), (303, "https://site.test/en/subscribe/confirmed"))
        self.assertEqual(self.get(f"/api/subscribe/confirm?t={token}&l=en")[1], "https://site.test/en/subscribe/invalid")
        reader = self.store.subscribed()[0]
        self.assertEqual(reader["lang"], "en")
        self.assertEqual(self.get(f"/api/subscribe/unsubscribe?t={reader['unsub_token']}")[1],
                         f"https://site.test/en/subscribe/unsubscribed#t={reader['unsub_token']}")
        self.assertIn("周报语言：英文（在英文站订阅）", self.feishu.texts(2)[0])

    def test_the_language_chosen_last_wins_and_the_page_is_noted(self):
        self.post("/api/subscribe/", {"email": "c@example.com", "lang": "en", "page": "zh"})
        self.assertEqual(tuple(self.store.db.execute("SELECT lang, page_lang FROM subscribers").fetchone()), ("en", "zh"))
        self.age_confirm_mail("c@example.com", 1)
        self.post("/api/subscribe/", {"email": "c@example.com", "lang": "zh"})  # signs up again, now for Chinese
        self.assertEqual(tuple(self.store.db.execute("SELECT lang, page_lang FROM subscribers").fetchone()), ("zh", "zh"))
        self.assertEqual(self.outbox_mails()[-1]["Subject"], "请确认订阅：AI × 金融周报")
        # a language that does not exist: the page's (a page without the choice at all: Chinese, as before)
        self.post("/api/subscribe/", {"email": "odd@example.com", "lang": "fr", "page": "en"})
        rows = dict(self.store.db.execute("SELECT email, lang FROM subscribers").fetchall())
        self.assertEqual(rows["odd@example.com"], "en")

    def test_the_page_and_button_of_the_sign_up_are_noted(self):
        self.post("/api/subscribe/", {"email": "p@example.com", "from": "/en/arxiv/", "source": "header"})
        self.post("/api/subscribe/", {"email": "q@example.com", "from": "https://evil.example/x", "source": "<script>"})
        rows = {e: (p, s) for e, p, s in self.store.db.execute("SELECT email, source_page, source FROM subscribers")}
        self.assertEqual(rows, {"p@example.com": ("/en/arxiv/", "header"), "q@example.com": (None, None)})
        texts = self.feishu.texts(2)  # two sign-ups, told in whatever order the notes arrive
        self.assertEqual(sum("来自 /en/arxiv/" in x for x in texts), 1)
        self.assertFalse(any("evil.example" in x for x in texts))

    def test_a_reader_who_left_can_say_why_once(self):
        self.post("/api/subscribe/", {"email": "l@example.com"})
        token = self.outbox_tokens()[-1]
        self.get(f"/api/subscribe/confirm?t={token}")
        unsub = self.store.subscribed()[0]["unsub_token"]
        # still subscribed: nothing to say yet
        self.assertEqual(self.post("/api/subscribe/leaving", {"t": unsub, "reason": "too-often"})[0], 404)
        self.get(f"/api/subscribe/unsubscribe?t={unsub}")
        self.assertEqual(self.post("/api/subscribe/leaving", {"t": unsub, "reason": "boring"})[0], 400)
        self.assertEqual(self.post("/api/subscribe/leaving", {"t": "nobody-token", "reason": "other"})[0], 404)
        self.assertEqual(self.post("/api/subscribe/leaving", {"t": unsub, "reason": "too-often", "text": "kept only for other"})[1], {"ok": True})
        self.assertEqual(self.post("/api/subscribe/leaving", {"t": unsub, "reason": "other", "text": "  想要  英文版 " + "x" * 400})[1], {"ok": True})
        row = self.store.db.execute("SELECT email, reason, text FROM leaving").fetchall()
        self.assertEqual(len(row), 1)
        self.assertEqual(row[0][:2], ("l@example.com", "other"))
        self.assertTrue(row[0][2].startswith("想要 英文版 x") and len(row[0][2]) == ss.LEAVING_MAX_CHARS)
        self.assertTrue(any(t.startswith("退订原因：l@example.com｜其他｜想要 英文版") for t in self.feishu.texts(4)))

    def test_mail_services_that_fetch_pictures_are_named(self):
        self.assertEqual(ss.mail_proxy("Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)"), "gmail")
        self.assertEqual(ss.mail_proxy("Mozilla/5.0"), "apple")
        self.assertEqual(ss.mail_proxy("YahooMailProxy; https://help.yahoo.com/kb/yahoo-mail-proxy-SLN28749.html"), "yahoo")
        self.assertEqual(ss.mail_proxy("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148"), "")
        self.assertEqual(ss.mail_proxy(""), "")

    def test_a_database_from_before_languages_gets_the_columns_and_reads_chinese(self):
        path = Path(self.tmp.name) / "old.db"
        db = sqlite3.connect(path)
        db.execute("CREATE TABLE subscribers (email TEXT PRIMARY KEY, domains TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL,"
                   " confirm_token TEXT UNIQUE, unsub_token TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, confirm_sent_at TEXT,"
                   " confirmed_at TEXT, unsubscribed_at TEXT, reminded_at TEXT)")
        db.execute("INSERT INTO subscribers VALUES ('a@example.com','[]','subscribed',NULL,'u1','2026-12-01T00:00:00+00:00',NULL,"
                   "'2026-12-01T01:00:00+00:00',NULL,NULL)")
        db.commit()
        db.close()
        store = ss.Store(str(path))
        self.assertEqual([(r["email"], r["lang"]) for r in store.subscribed()], [("a@example.com", "zh")])
        self.assertIsNone(store.db.execute("SELECT page_lang FROM subscribers").fetchone()[0])
        self.assertEqual(store.db.execute("SELECT source_page, source FROM subscribers").fetchone(), (None, None))
        self.assertEqual((store.opens("2026-w51"), store.hits("2026-w51")), ([], []))  # the new tables are there, empty

    def test_the_sign_up_page_learns_that_the_link_was_clicked(self):
        """The reader signs up on one device and clicks the link on another: the first page asks and is told."""
        _, body, _ = self.post("/api/subscribe/", {"email": "two@example.com"})
        watch = body["watch"]
        code, body, headers = self.get_json(f"/api/subscribe/status?w={watch}", origin="https://barca0412.github.io")
        self.assertEqual((code, body), (200, {"ok": True, "confirmed": False}))
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "https://barca0412.github.io")
        self.assertEqual(headers.get("Cache-Control"), "no-store")
        self.get(f"/api/subscribe/confirm?t={self.outbox_tokens()[0]}")
        self.assertEqual(self.get_json(f"/api/subscribe/status?w={watch}")[1], {"ok": True, "confirmed": True})
        # the key cannot confirm, unsubscribe or change anything
        self.assertEqual(self.get(f"/api/subscribe/confirm?t={watch}")[1], "https://site.test/subscribe/invalid")
        self.assertEqual(self.get(f"/api/subscribe/unsubscribe?t={watch}")[1], "https://site.test/subscribe/invalid")
        self.assertEqual(self.post("/api/subscribe/domains", {"t": watch, "domains": []})[1], {"ok": False})
        # unknown or missing key
        self.assertEqual(self.get_json("/api/subscribe/status?w=nobody")[:2], (404, {"ok": False}))
        self.assertEqual(self.get_json("/api/subscribe/status")[0], 404)

    def test_the_status_never_tells_that_an_address_was_already_subscribed(self):
        self.post("/api/subscribe/", {"email": "old@example.com"})
        self.get(f"/api/subscribe/confirm?t={self.outbox_tokens()[0]}")
        self.store.db.execute("UPDATE subscribers SET confirmed_at=? WHERE email=?",
                              ((datetime.now(timezone.utc) - timedelta(days=30)).isoformat(timespec="seconds"), "old@example.com"))
        _, known, _ = self.post("/api/subscribe/", {"email": "old@example.com"})  # somebody else types the address
        _, unknown, _ = self.post("/api/subscribe/", {"email": "new@example.com"})
        answers = [self.get_json(f"/api/subscribe/status?w={b['watch']}")[:2] for b in (known, unknown)]
        self.assertEqual(answers, [(200, {"ok": True, "confirmed": False})] * 2)

    def test_a_watch_key_ends_after_an_hour_and_old_ones_make_room(self):
        watchers = ss.Watchers(ttl=3600, limit=2)
        first, second = watchers.add("a@example.com"), watchers.add("b@example.com")
        self.assertEqual(watchers.get(first)[0], "a@example.com")
        third = watchers.add("c@example.com")  # over the limit: the oldest is forgotten
        self.assertEqual([watchers.get(k) is not None for k in (first, second, third)], [False, True, True])
        email, since, made = watchers.items[second]
        watchers.items[second] = (email, since, made - 3601)
        self.assertIsNone(watchers.get(second))
        self.assertGreaterEqual(len(first), 24)

    def test_known_address_gets_no_new_mail_and_same_answer(self):
        self.post("/api/subscribe/", {"email": "a@example.com"})
        self.get(f"/api/subscribe/confirm?t={self.outbox_tokens()[0]}")
        code, body, _ = self.post("/api/subscribe/", {"email": "a@example.com", "domains": ["credit-banking"]})
        self.assertEqual((code, set(body)), (200, {"ok", "watch"}))
        self.assertEqual(len(self.outbox_tokens()), 1)
        self.assertEqual(self.store.subscribed()[0]["domains"], ["d:credit-banking"])
        # signing up once more without picks (the small card has no grid) keeps the earlier ones
        self.post("/api/subscribe/", {"email": "a@example.com"})
        self.assertEqual(self.store.subscribed()[0]["domains"], ["d:credit-banking"])

    def test_pending_resend_is_throttled(self):
        self.post("/api/subscribe/", {"email": "b@example.com"})
        self.post("/api/subscribe/", {"email": "b@example.com"})
        self.assertEqual(len(self.outbox_tokens()), 1)

    def test_confirm_mail_has_a_web_version_with_the_readers_picks(self):
        self.post("/api/subscribe/", {"email": "m@example.com", "domains": ["d:trading|t:forecasting", "d:credit-banking", "t:pricing"]})
        (mail,) = self.outbox_mails()
        self.assertEqual(mail["Subject"], "请确认订阅：AI × 金融周报")
        self.assertEqual(mail["To"], "m@example.com")
        self.assertIn("AI + Finance Open Platform", mail["From"])
        self.assertTrue(mail["Date"])
        self.assertEqual(mail["Auto-Submitted"], "auto-generated")
        text = mail.get_body(("plain",)).get_content()
        page = mail.get_body(("html",)).get_content()
        link = f"https://site.test/api/subscribe/confirm?t={self.outbox_tokens()[0]}"
        for body in (text, page):
            self.assertIn(link, body)
            self.assertIn("交易执行 × 预测、信用银行（全部任务）、定价（全部领域）", body)
            self.assertIn("https://site.test/weekly/", body)
            self.assertNotIn("发信邮箱尚未开通", body)  # that sentence is only for readers who waited
            self.assertNotIn("Quant Group", body)
        self.assertIn(">确认订阅</a>", page)
        self.assertNotIn("<img", page)  # no pictures, no open tracking
        self.assertTrue(text.startswith("您好：\n\n感谢您订阅「AI × 金融周报」。为确认该邮箱由您本人使用，请点击下方链接完成确认。"))
        self.assertIn("请点击下方按钮完成确认。确认后，您将每周收到最新一期周报。", page)
        self.assertNotRegex(text + page, "周一|星期一")  # weekly, but no promise of a weekday
        self.assertNotRegex(text + page, "你|我们会|点下面")  # formal throughout: 您, not 你
        self.assertRegex(page, r'<table role="presentation" align="center"[^>]*><tr>\s*<td align="center" bgcolor')  # the button, centred
        # the sign-off closes the mail at the bottom right: the site's name, then its address on a line of its own
        self.assertTrue(text.endswith("\nAI+金融开放平台\nhttps://site.test\n"))
        self.assertRegex(page, r'<td class="px" align="right"[^>]*>\s*<p[^>]*>AI\+金融开放平台</p>\s*<p[^>]*><a href="https://site.test"[^>]*>site.test</a></p>\s*</td></tr>\s*</table>')

    def test_confirm_mail_without_picks_says_papers_are_spread_evenly(self):
        mail = ss.confirm_mail(self.cfg, "tok")
        for body in (mail["text"], mail["html"]):
            self.assertIn("您未选择关注方向，每期论文将在各方向中均衡选取。", body)

    def test_one_reminder_after_three_days_with_the_same_link(self):
        self.post("/api/subscribe/", {"email": "r@example.com", "domains": ["trading"]})
        (token,) = self.outbox_tokens()
        mailer, feishu = ss.Mailer(self.cfg), ss.Feishu({})
        self.age_confirm_mail("r@example.com", 2)
        self.assertEqual(self.store.pending_to_remind(), [])  # too early
        self.age_confirm_mail("r@example.com", 4)
        self.assertEqual(ss.send_confirms(self.store, mailer, self.cfg, feishu, dry_run=True, remind=True), 0)
        self.assertEqual(len(self.outbox_mails()), 1)  # a dry run mails nothing
        self.assertEqual(ss.send_confirms(self.store, mailer, self.cfg, feishu, remind=True), 0)
        first, reminder = self.outbox_mails()
        self.assertEqual(reminder["Subject"], "提醒：请确认订阅 AI × 金融周报")
        self.assertIn("目前尚未完成邮箱确认", reminder.get_body(("plain",)).get_content())
        self.assertIn("我们不会再次提醒", reminder.get_body(("plain",)).get_content())
        self.assertIn(f"confirm?t={token}", reminder.get_body(("html",)).get_content())  # the first mail's link still works
        # never a second reminder, however long the reader waits
        self.age_confirm_mail("r@example.com", 5)
        self.assertEqual(ss.send_confirms(self.store, mailer, self.cfg, feishu, remind=True), 0)
        self.assertEqual(len(self.outbox_mails()), 2)
        self.assertEqual(self.get(f"/api/subscribe/confirm?t={token}")[1], "https://site.test/subscribe/confirmed")

    def test_confirmed_readers_are_not_reminded(self):
        self.post("/api/subscribe/", {"email": "c@example.com"})
        self.get(f"/api/subscribe/confirm?t={self.outbox_tokens()[0]}")
        self.age_confirm_mail("c@example.com", 9)
        self.assertEqual(self.store.pending_to_remind(), [])

    def test_sample_mail_confirms_nobody(self):
        mailer = ss.Mailer(self.cfg)
        self.assertEqual(ss.send_test(mailer, self.cfg, "not an address"), 1)
        self.assertEqual(ss.send_test(mailer, self.cfg, "t@example.com", kind="queued", picks=["d:trading"]), 0)
        (mail,) = self.outbox_mails()
        self.assertEqual(mail["Subject"], "[测试] 请确认订阅：AI × 金融周报")
        self.assertIn("发信邮箱尚未开通", mail.get_body(("plain",)).get_content())
        self.assertEqual(self.store.counts(), {})  # no subscriber was created
        self.assertEqual(self.get(f"/api/subscribe/confirm?t={self.outbox_tokens()[0]}")[1], "https://site.test/subscribe/invalid")

    def test_rejects_bad_input_and_honeypot(self):
        code, body, _ = self.post("/api/subscribe/", {"email": "bot@example.com", "website": "http://spam"})
        self.assertEqual((code, set(body)), (200, {"ok", "watch"}))  # looks fine to the bot, but nothing stored or sent
        self.assertEqual(self.get_json(f"/api/subscribe/status?w={body['watch']}")[0], 404)
        self.assertEqual(self.store.counts(), {})
        self.assertEqual(self.post("/api/subscribe/", {"email": "not-an-email"})[1]["error"], "bad-email")
        self.assertEqual(self.post("/api/subscribe/", {"email": "c@example.com", "domains": ["unknown"]})[1]["error"], "bad-domains")
        # invalid attempts count toward the per-IP limit too (3 in this test setup)
        self.assertEqual(self.post("/api/subscribe/", {"email": "c@example.com", "domains": ["x", "y", "z", "w"]})[0], 429)
        self.assertEqual(ss.clean_domains([f"d:x{i}" for i in range(10)], []), None)
        self.assertEqual(self.get("/api/subscribe/unsubscribe?t=nope")[1], "https://site.test/subscribe/invalid")

    def test_rate_limit(self):
        for i in range(3):
            self.post("/api/subscribe/", {"email": f"r{i}@example.com"})
        self.assertEqual(self.post("/api/subscribe/", {"email": "r9@example.com"})[0], 429)

    def test_one_click_unsubscribe_post(self):
        self.post("/api/subscribe/", {"email": "d@example.com"})
        self.get(f"/api/subscribe/confirm?t={self.outbox_tokens()[0]}")
        t = self.store.subscribed()[0]["unsub_token"]
        req = urllib.request.Request(f"{self.base}/api/subscribe/unsubscribe?t={t}", data=b"List-Unsubscribe=One-Click", method="POST")
        with OPENER.open(req) as r:
            self.assertEqual(r.status, 200)
        self.assertEqual(self.store.subscribed(), [])


class RefusedAddressTest(FlowTest):
    """12-30: the mail server would not take the address. The reader is told to check it (400 mail-rejected);
    any other failure stays ours (502 mail-failed)."""
    def test_refused_address_and_other_failures(self):
        class Refusing(ss.Mailer):
            def send(self, to, *args, **kwargs):
                if to == "refused@example.com":
                    raise smtplib.SMTPRecipientsRefused({to: (501, b"Bad address syntax")})
                raise TimeoutError()
        handler = ss.make_handler(self.store, Refusing(self.cfg), self.cfg, ss.RateLimiter(3, 3600), ss.Feishu(self.cfg))
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.base = f"http://127.0.0.1:{server.server_address[1]}"
        status, body, _ = self.post("/api/subscribe", {"email": "refused@example.com", "domains": ["d:trading"]})
        self.assertEqual((status, body.get("error")), (400, "mail-rejected"))
        status, body, _ = self.post("/api/subscribe", {"email": "slow@example.com", "domains": ["d:trading"]})
        self.assertEqual((status, body.get("error")), (502, "mail-failed"))


class QueueModeTest(FlowTest):
    """No mail service yet: store as pending, tell the reader, notify Feishu, mail later."""
    MODE = "queue"

    def test_double_opt_in_then_unsubscribe(self):  # replaced by the queue-mode flow below
        pass

    def test_an_english_reader_gets_english_mails_and_english_pages(self):  # no mail yet: see send-confirms below
        self.post("/api/subscribe/", {"email": "en@example.com", "lang": "en", "page": "en"})
        cfg = dict(self.cfg, MAIL_MODE="outbox")
        with redirect_stdout(io.StringIO()):
            ss.send_confirms(self.store, ss.Mailer(cfg), cfg, ss.Feishu({}))
        self.assertEqual(self.outbox_mails()[-1]["Subject"], "Please confirm your subscription: AI × Finance Weekly")

    def test_the_language_chosen_last_wins_and_the_page_is_noted(self):
        self.post("/api/subscribe/", {"email": "c@example.com", "lang": "en", "page": "zh"})
        self.post("/api/subscribe/", {"email": "c@example.com", "lang": "zh"})
        self.assertEqual(tuple(self.store.db.execute("SELECT lang, page_lang FROM subscribers").fetchone()), ("zh", "zh"))

    def test_a_reader_who_left_can_say_why_once(self):  # no confirm mail yet: the flow above covers it
        pass

    def test_the_sign_up_page_learns_that_the_link_was_clicked(self):  # no mail yet, so no link to click
        pass

    def test_the_status_never_tells_that_an_address_was_already_subscribed(self):
        pass

    def test_known_address_gets_no_new_mail_and_same_answer(self):
        pass

    def test_pending_resend_is_throttled(self):
        pass

    def test_one_click_unsubscribe_post(self):
        pass

    def test_confirm_mail_has_a_web_version_with_the_readers_picks(self):
        pass

    def test_one_reminder_after_three_days_with_the_same_link(self):
        pass

    def test_confirmed_readers_are_not_reminded(self):
        pass

    def test_sample_mail_confirms_nobody(self):
        pass

    def test_queue_then_send_confirms(self):
        code, body, _ = self.post("/api/subscribe/", {"email": "q@example.com", "domains": ["trading", "credit-banking"]})
        body.pop("watch")
        self.assertEqual((code, body), (200, {"ok": True, "queued": True}))
        self.assertEqual(self.outbox_tokens(), [])  # nothing mailed
        self.assertEqual(self.store.counts(), {"pending": 1})
        self.assertEqual(self.feishu.texts(1), ["新订阅：q@example.com｜关心：交易与执行（整行）、信用、银行与支付（整行）｜周报语言：中文｜现有 1 人（确认信待发）"])
        # same address again: same answer, no second notification
        self.assertEqual(set(self.post("/api/subscribe/", {"email": "q@example.com"})[1]), {"ok", "queued", "watch"})
        time.sleep(0.2)
        self.assertEqual(len(self.feishu.posts), 1)
        # an unsent confirm token cannot be used
        tok = self.store.db.execute("SELECT confirm_token FROM subscribers").fetchone()[0]
        self.assertEqual(self.get(f"/api/subscribe/confirm?t={tok}")[1], "https://site.test/subscribe/invalid")
        # mail service arrives: send-confirms mails every queued address once
        cfg = dict(self.cfg, MAIL_MODE="outbox")
        self.assertEqual(ss.send_confirms(self.store, ss.Mailer(cfg), cfg, ss.Feishu(cfg)), 0)
        tokens = self.outbox_tokens()
        self.assertEqual(len(tokens), 1)
        # the late mail says why it is late, with the day the reader signed up (Beijing time)
        (mail,) = [email.message_from_bytes(f.read_bytes(), policy=email.policy.default)
                   for f in Path(cfg["OUTBOX"] + ".d").glob("*.eml")]
        day = datetime.now(timezone(timedelta(hours=8)))
        self.assertIn(f"您于 {day.month} 月 {day.day} 日提交订阅时，我们的发信邮箱尚未开通，确认邮件因此延迟至今，敬请谅解。", mail.get_body(("html",)).get_content())
        self.assertIn("交易执行（全部任务）、信用银行（全部任务）", mail.get_body(("plain",)).get_content())
        self.assertEqual(ss.send_confirms(self.store, ss.Mailer(cfg), cfg, ss.Feishu(cfg)), 0)
        self.assertEqual(len(self.outbox_tokens()), 1)  # not mailed twice
        self.assertEqual(self.get(f"/api/subscribe/confirm?t={tokens[0]}")[1], "https://site.test/subscribe/confirmed")
        self.assertEqual(self.store.counts(), {"subscribed": 1})

    def test_send_confirms_refuses_without_mail_service(self):
        self.post("/api/subscribe/", {"email": "z@example.com"})
        self.assertEqual(ss.send_confirms(self.store, ss.Mailer(self.cfg), self.cfg, ss.Feishu({})), 1)
        self.assertEqual([r["email"] for r in self.store.pending_unsent()], ["z@example.com"])


class AccountTest(unittest.TestCase):
    """The personal page: the reader nginx names after checking the sign-in, no confirm mail."""
    MODE = "outbox"
    tearDown, post, outbox_mails = FlowTest.tearDown, FlowTest.post, FlowTest.outbox_mails  # FlowTest's own tests do not run twice

    def setUp(self):
        FlowTest.setUp(self)
        self.cfg["ACCOUNT_ENDPOINT"] = "1"

    def call(self, body=None, who="reader@example.com", origin=None):
        headers = {"X-Account-Id": "user_1", "X-Account-Email": who} if who else {}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if origin:
            headers["Origin"] = origin
        req = urllib.request.Request(self.base + "/api/subscribe/account", method="POST" if body is not None else "GET",
                                     data=json.dumps(body).encode() if body is not None else None, headers=headers)
        try:
            with OPENER.open(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")

    def test_off_unless_configured_and_needs_the_headers(self):
        self.cfg["ACCOUNT_ENDPOINT"] = "0"
        self.assertEqual(self.call()[0], 401)
        self.cfg["ACCOUNT_ENDPOINT"] = "1"
        self.assertEqual(self.call(who=None)[0], 401)
        self.assertEqual(self.call(who="not-an-address")[0], 401)
        self.assertEqual(self.call(), (200, {"ok": True, "weekly": "none", "subscribed": False, "lang": None, "topics": [],
                                             "launch_notify": False}))

    def test_subscribing_in_the_onboarding_is_not_told_twice(self):
        before = len(self.feishu.texts(0))
        self.call({"subscribed": True, "page": "zh", "onboarding": True})
        self.assertEqual(self.store.account_state("reader@example.com")["weekly"], "subscribed")
        time.sleep(0.3)
        self.assertEqual(len(self.feishu.texts(0)), before)

    def test_pending_reader_confirms_with_one_click_and_no_mail(self):
        self.post("/api/subscribe", {"email": "reader@example.com", "domains": ["d:trading"], "lang": "en"})
        mails = len(self.outbox_mails())
        code, state = self.call()
        self.assertEqual((state["weekly"], state["lang"], state["topics"]), ("pending", "en", ["d:trading"]))
        # Signing in changes nothing; ticking the box does.
        code, state = self.call({"subscribed": True, "page": "zh"})
        self.assertEqual((code, state["weekly"], state["lang"], state["topics"]), (200, "subscribed", "en", ["d:trading"]))
        self.assertEqual(len(self.outbox_mails()), mails)
        row = self.store.db.execute("SELECT confirm_token, confirmed_at FROM subscribers WHERE email='reader@example.com'").fetchone()
        self.assertIsNone(row[0]); self.assertTrue(row[1])
        self.assertIn("新订阅（个人主页）：reader@example.com（原来待确认）", self.feishu.texts(2)[-1])

    def test_new_reader_subscribes_changes_and_leaves(self):
        code, state = self.call({"subscribed": True, "topics": ["d:asset-pricing"], "language": "zh", "page": "zh"})
        self.assertEqual((state["weekly"], state["topics"]), ("subscribed", ["d:asset-pricing"]))
        src = self.store.db.execute("SELECT source, source_page FROM subscribers WHERE email='reader@example.com'").fetchone()
        self.assertEqual(src, ("account", "/account/"))
        self.assertEqual(self.call({"topics": ["d:credit-banking", "t:nope"]}), (400, {"ok": False, "error": "bad-domains"}))
        self.assertEqual(self.call({"language": "fr"}), (400, {"ok": False, "error": "bad-language"}))
        self.assertEqual(self.call({"topics": ["d:credit-banking"], "language": "en"})[1]["topics"], ["d:credit-banking"])
        self.assertEqual(self.call()[1]["lang"], "en")
        code, state = self.call({"subscribed": False})
        self.assertEqual(state["weekly"], "unsubscribed")
        self.assertIn("退订（个人主页）：reader@example.com", self.feishu.texts(2)[-1])

    def test_files_login_sends_the_reader_on_to_the_page_of_the_file(self):
        status, location = FlowTest.get(self, "/api/subscribe/files-login?u=/files/" + urllib.request.quote("论文") + "/A&B.pdf")
        self.assertEqual((status, location), (303, "https://site.test/library/read?f=" + urllib.request.quote("论文", safe="") + "/A%26B.pdf"))
        self.assertEqual(FlowTest.get(self, "/api/subscribe/files-login")[1], "https://site.test/library/")

    def test_files_login_passes_on_why_a_file_was_not_handed_out_today(self):
        report = "/files/" + urllib.request.quote("资料") + "/A.pdf?download=1&pay=1"
        status, location = FlowTest.get(self, "/api/subscribe/files-login?limit=confirm&u=" + report)
        self.assertEqual((status, location), (303, "https://site.test/library/read?f=" + urllib.request.quote("资料", safe="") + "/A.pdf&limit=confirm"))
        code = "/files/" + "/".join(urllib.request.quote(x) for x in ["资料", "研报复现代码", "因子", "动量", "a.py"])
        self.assertTrue(FlowTest.get(self, "/api/subscribe/files-login?limit=read_cap&u=" + code)[1].endswith("&limit=read_cap"))
        # Only the known reasons; anything else is part of the address and ignored.
        self.assertEqual(FlowTest.get(self, "/api/subscribe/files-login?limit=<x>&u=/files/a.pdf")[1], "https://site.test/library/")
        self.assertEqual(FlowTest.get(self, "/api/subscribe/files-login?u=/x")[1], "https://site.test/library/")

    def test_changes_without_a_row_store_nothing_and_other_sites_are_refused(self):
        self.assertEqual(self.call({"topics": ["d:trading"]})[1]["weekly"], "none")
        self.assertEqual(self.store.db.execute("SELECT COUNT(*) FROM subscribers").fetchone()[0], 0)
        self.assertEqual(self.call({"subscribed": True}, origin="https://evil.example")[0], 403)


    def test_launch_notify_is_asked_for_cancelled_and_mailed_once(self):
        code, state = self.call({"launch_notify": True, "page": "en", "path": "/en/agent/"})
        self.assertEqual((code, state["launch_notify"], state["weekly"]), (200, True, "none"))
        time.sleep(0.3)
        self.assertFalse(any("上线提醒" in t for t in self.feishu.texts(0)))  # the account service tells the feedback group
        notes = len(self.feishu.texts(0))
        self.assertTrue(self.call({"launch_notify": True})[1]["launch_notify"])  # twice is once
        self.assertEqual(len(self.feishu.texts(0)), notes)
        self.assertEqual(self.call({"launch_notify": "yes"}), (400, {"ok": False, "error": "bad-request"}))
        self.assertEqual(self.call({"launch_notify": True}, who=None)[0], 401)
        self.assertTrue(self.call()[1]["launch_notify"])
        self.call({"launch_notify": True}, who="other@example.com")
        self.assertFalse(self.call({"launch_notify": False}, who="other@example.com")[1]["launch_notify"])
        # Listing sends nothing; sending reaches the one who still asks, in the language of the page, and only once.
        mails = len(self.outbox_mails())
        self.assertEqual(ss.send_launch(self.store, ss.Mailer(self.cfg), self.cfg, ss.Feishu({})), 0)
        self.assertEqual(len(self.outbox_mails()), mails)
        self.assertEqual(ss.send_launch(self.store, ss.Mailer(self.cfg), self.cfg, ss.Feishu({}), send=True), 0)
        sent = self.outbox_mails()[mails:]
        self.assertEqual(len(sent), 1)
        self.assertEqual((sent[0]["To"], sent[0]["Subject"]), ("reader@example.com", "The new Agent connection is open"))
        self.assertIn("https://site.test/en/agent/", sent[0].get_body(("plain",)).get_content())
        ss.send_launch(self.store, ss.Mailer(self.cfg), self.cfg, ss.Feishu({}), send=True)
        self.assertEqual(len(self.outbox_mails()), mails + 1)


    def test_invite_goes_once_to_pending_readers_only(self):
        self.store.subscribe("pending-zh@example.com", [], send=False)
        self.store.subscribe("pending-en@example.com", [], send=False, lang="en")
        self.store.subscribe("done@example.com", [], send=False)
        self.store.db.execute("UPDATE subscribers SET status='subscribed' WHERE email='done@example.com'")
        mailer, feishu = ss.Mailer(self.cfg), ss.Feishu({})
        mails = len(self.outbox_mails())
        self.assertEqual(ss.send_invite(self.store, mailer, self.cfg, feishu), 0)  # listing sends nothing
        self.assertEqual(len(self.outbox_mails()), mails)
        self.assertEqual(ss.send_invite(self.store, mailer, self.cfg, feishu, send=True), 0)
        sent = {m["To"]: m for m in self.outbox_mails()[mails:]}
        self.assertEqual(set(sent), {"pending-zh@example.com", "pending-en@example.com"})
        self.assertEqual(sent["pending-zh@example.com"]["Subject"], "AI+金融开放平台新版上线，欢迎您登录使用")
        self.assertIn("打开平台，登录后确认订阅：https://site.test\n登录按钮在网页右上角", sent["pending-zh@example.com"].get_body(("plain",)).get_content())
        self.assertIn("https://site.test/en/", sent["pending-en@example.com"].get_body(("plain",)).get_content())
        for mail in sent.values():
            self.assertIn("</html>", mail.get_body(("html",)).get_content())
        self.assertTrue(sent["pending-en@example.com"]["Subject"].startswith("The new AI + Finance Open Platform"))
        ss.send_invite(self.store, mailer, self.cfg, feishu, send=True)  # nobody twice
        self.assertEqual(len(self.outbox_mails()), mails + 2)

    def test_letters_have_a_page_and_the_same_words_as_plain_text(self):
        site = "https://site.test"
        for make, lang, address in ((ss.invite_mail, "zh", site), (ss.invite_mail, "en", site + "/en/"),
                                    (ss.launch_mail, "zh", site + "/agent/"), (ss.launch_mail, "en", site + "/en/agent/")):
            mail = make(lang, site)
            self.assertIn(f'<a href="{address}" style="display:block;', mail["html"])  # the button
            self.assertIn(address, mail["text"])
            shown = html.unescape(re.sub(r"<[^>]+>", "", mail["html"].split("<body")[1])).replace("\xa0", " ")
            for line in mail["text"].splitlines():
                if len(line) > 60 and "http" not in line and not re.match(r"\d\. ", line):
                    self.assertIn(line, shown)
            for part in (mail["html"], mail["text"]):
                self.assertNotIn("你", part)
                self.assertNotIn("/account/", part)
                self.assertNotIn("None", part)
            self.assertNotRegex(mail["html"], r"border-left|gradient|box-shadow")

    def test_a_mail_without_a_page_is_refused(self):
        mails = len(self.outbox_mails())
        with self.assertRaises(TypeError):
            ss.Mailer(self.cfg).send("a@example.com", "s", "only text")
        with self.assertRaises(ValueError):
            ss.Mailer(self.cfg).send("a@example.com", "s", "only text", "")
        self.assertEqual(len(self.outbox_mails()), mails)


class FilePageTest(unittest.TestCase):
    def test_a_guarded_file_leads_to_its_page_on_the_site(self):
        q = urllib.request.quote
        self.assertEqual(ss.file_page("/files/" + q("论文/某篇.pdf")), "/library/read?f=" + q("论文", safe="") + "/" + q("某篇.pdf", safe=""))
        code = "/files/" + q("资料/研报复现代码/择时/策略A/src/main.py")
        self.assertEqual(ss.file_page(code), "/library/code?d=" + "/".join(q(x, safe="") for x in ["资料", "研报复现代码", "择时", "策略A"])
                         + "&f=" + q("src", safe="") + "/" + q("main.py", safe=""))
        self.assertEqual(ss.file_page("/files/" + q("报告") + "/A&B.pdf"), "/library/read?f=" + q("报告", safe="") + "/A%26B.pdf")
        for odd in ("/files/../etc/passwd", "https://evil.example/files/x.pdf", "/elsewhere.pdf", "/files/journals/jf/2026-01/a-data.zip"):
            self.assertTrue(ss.file_page(odd).startswith("/library/"), odd)
        self.assertNotIn("evil", ss.file_page("//evil.example/files/x.pdf"))


class PicksTest(unittest.TestCase):
    def test_rows_columns_and_cells(self):
        allowed = ["trading", "credit-banking"]
        self.assertEqual(ss.clean_domains(["d:trading", "t:forecasting", "d:credit-banking|t:pricing", "trading"], allowed),
                         ["d:trading", "t:forecasting", "d:credit-banking|t:pricing"])
        self.assertIsNone(ss.clean_domains(["t:unknown"], allowed))
        self.assertIsNone(ss.clean_domains(["d:other|t:pricing"], allowed))
        self.assertIsNone(ss.clean_domains(["d:trading|x:pricing"], allowed))
        self.assertEqual(len(ss.clean_domains([f"t:{t}" for t in ss.TASK_NAMES], allowed)), 9)
        self.assertEqual(ss.domain_label(["d:trading|t:forecasting", "t:pricing", "d:trading"]), "交易与执行×预测、定价（整列）、交易与执行（整行）")


class FeishuSignTest(unittest.TestCase):
    def test_signature_matches_feishu_rule(self):
        import base64, hashlib, hmac
        f = ss.Feishu({"FEISHU_WEBHOOK": "x", "FEISHU_SECRET": "abc"})
        body = f.payload("hi", ts=1700000000)
        expect = base64.b64encode(hmac.new(b"1700000000\nabc", digestmod=hashlib.sha256).digest()).decode()
        self.assertEqual(body, {"msg_type": "text", "content": {"text": "hi"}, "timestamp": "1700000000", "sign": expect})
        self.assertNotIn("sign", ss.Feishu({"FEISHU_WEBHOOK": "x"}).payload("hi"))

    def test_mode_picked_from_config(self):
        self.assertEqual(ss.Mailer(ss.load_config(None)).mode, "queue")
        cfg = ss.load_config(None)
        cfg.update(SMTP_HOST="smtp.example", MAIL_FROM="a@example.com")
        self.assertEqual(ss.Mailer(cfg).mode, "smtp")


class SubscribeLimitTest(unittest.TestCase):
    def test_sixty_an_hour_by_default_and_the_setting_changes_it(self):
        self.assertEqual(ss.subscribe_limit({}), 60)
        self.assertEqual(ss.subscribe_limit({"SUBSCRIBE_PER_IP_HOUR": "200"}), 200)
        for odd in ("", "abc", "0", "-3"):
            self.assertEqual(ss.subscribe_limit({"SUBSCRIBE_PER_IP_HOUR": odd}), 60)
        self.assertEqual(ss.load_config(None).get("SUBSCRIBE_PER_IP_HOUR"), "")


if __name__ == "__main__":
    unittest.main()
