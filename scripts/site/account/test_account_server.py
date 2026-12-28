"""Tests: python3 -m unittest scripts/site/account/test_account_server.py (binds 127.0.0.1, talks to a fake Logto)."""
import json
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "subscribe"))
import account_server as acc  # noqa: E402
import file_previews as fp  # noqa: E402
import subscribe_server as ss  # noqa: E402

SITE = "https://quant.hfthnu.com"


class Service:
    """The account service on a free port, with a fake Logto and a fresh subscription database."""

    def __init__(self, limits=None):
        self.tmp = tempfile.TemporaryDirectory()
        self.logto = acc.FakeLogto().start()
        self.db = str(Path(self.tmp.name) / "subscribers.db")
        cfg = acc.load_config(None)
        cfg.update(LOGTO_ENDPOINT=self.logto.url, LOGTO_M2M_ID="id", LOGTO_M2M_SECRET="secret",
                   SESSION_KEY="k" * 40, SUBSCRIBE_DB=self.db, SUBSCRIBE_CODE=str(HERE.parent / "subscribe"))
        self.accounts = acc.build(cfg)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), acc.make_handler(self.accounts, acc.Limiter(limits or acc.LIMITS)))
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.cookie = None

    def close(self):
        self.server.shutdown()
        self.logto.server.shutdown()
        self.tmp.cleanup()

    def call(self, method, path, body=None, headers=None, cookie=True):
        data = json.dumps(body).encode() if body is not None else None
        h = {"Content-Type": "application/json", "Origin": SITE, **(headers or {})}
        if cookie and self.cookie:
            h["Cookie"] = f"{acc.COOKIE}={self.cookie}"
        req = urllib.request.Request(self.url + path, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                status, raw, set_cookie = r.status, r.read(), r.headers.get("Set-Cookie")
        except urllib.error.HTTPError as exc:
            status, raw, set_cookie = exc.code, exc.read(), exc.headers.get("Set-Cookie")
        if set_cookie:
            value = set_cookie.split(";")[0].split("=", 1)[1]
            self.cookie = value or None
        return status, (json.loads(raw) if raw else None), set_cookie

    def sign_in(self, email, code=None):
        self.call("POST", "/api/account/code", {"email": email})
        return self.call("POST", "/api/account/verify", {"email": email, "code": code or self.logto.codes[email]})


class AccountTests(unittest.TestCase):
    def setUp(self):
        self.s = Service()
        self.uid = self.s.logto.add_user("Reader@Example.com", role="faculty", affiliation="示例研究院")

    def tearDown(self):
        self.s.close()

    def test_existing_reader_signs_in_and_the_cookie_guards_files(self):
        self.assertEqual(self.s.call("GET", "/api/account/check")[0], 401)
        status, body, cookie = self.s.sign_in("reader@example.com")
        self.assertEqual(status, 200)
        self.assertEqual(body["user"]["email"], "reader@example.com")
        self.assertEqual(body["user"]["org"], "示例研究院")
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Lax", cookie)
        self.assertIn("Secure", cookie)
        self.assertEqual(self.s.call("GET", "/api/account/check")[0], 204)
        status, body, _ = self.s.call("GET", "/api/account/me")
        self.assertEqual(body["user"]["role"], "faculty")
        self.assertEqual(body["user"]["weekly"], "none")
        self.s.call("POST", "/api/account/logout")
        self.assertIsNone(self.s.cookie)
        self.assertEqual(self.s.call("GET", "/api/account/check")[0], 401)

    def test_a_wrong_code_signs_nobody_in_and_attempts_are_limited(self):
        self.s.call("POST", "/api/account/code", {"email": "reader@example.com"})
        right = self.s.logto.codes["reader@example.com"]
        wrong = "000000" if right != "000000" else "111111"
        status, body, cookie = self.s.call("POST", "/api/account/verify", {"email": "reader@example.com", "code": wrong})
        self.assertEqual((status, body["error"], cookie), (400, "wrong-code", None))
        for _ in range(7):
            self.s.call("POST", "/api/account/verify", {"email": "reader@example.com", "code": wrong})
        status, body, _ = self.s.call("POST", "/api/account/verify", {"email": "reader@example.com", "code": right})
        self.assertEqual((status, body["error"]), (429, "too-many"))

    def test_codes_are_not_sent_twice_within_a_minute(self):
        self.assertEqual(self.s.call("POST", "/api/account/code", {"email": "a@example.com"})[0], 200)
        self.assertEqual(self.s.call("POST", "/api/account/code", {"email": "a@example.com"})[0], 429)
        self.assertEqual(self.s.call("POST", "/api/account/code", {"email": "bad"})[0], 400)

    def test_a_new_reader_fills_in_the_profile_and_agrees(self):
        status, body, cookie = self.s.sign_in("new@example.com")
        self.assertTrue(body["needs_profile"])
        self.assertIsNone(cookie)
        ticket = body["ticket"]
        self.assertEqual(self.s.call("POST", "/api/account/register", {"ticket": ticket, "role": "student", "org": "湖南大学"})[0], 400)
        self.assertEqual(self.s.call("POST", "/api/account/register", {"ticket": ticket, "role": "boss", "org": "x", "agree": True})[0], 400)
        # the ticket is not a session
        self.assertEqual(self.s.call("GET", "/api/account/check", headers={"Cookie": f"{acc.COOKIE}={ticket}"}, cookie=False)[0], 401)
        status, body, _ = self.s.call("POST", "/api/account/register", {"ticket": ticket, "role": "student", "org": " 湖南大学 ", "agree": True})
        self.assertEqual(status, 200)
        self.assertEqual(body["user"]["org"], "湖南大学")
        made = [u for u in self.s.logto.users.values() if u["primaryEmail"] == "new@example.com"][0]
        self.assertEqual(made["customData"]["role"], "student")
        self.assertIn("terms_at", made["customData"])
        self.assertEqual(self.s.call("GET", "/api/account/check")[0], 204)
        # the same ticket again (another tab) does not make a second account
        self.s.call("POST", "/api/account/register", {"ticket": ticket, "role": "student", "org": "湖南大学", "agree": True})
        self.assertEqual(sum(u["primaryEmail"] == "new@example.com" for u in self.s.logto.users.values()), 1)

    def test_an_expired_or_forged_cookie_is_dropped(self):
        self.s.sign_in("reader@example.com")
        good = self.s.cookie
        forged = good[:-2] + ("AA" if not good.endswith("AA") else "BB")
        status, body, cookie = self.s.call("GET", "/api/account/me", headers={"Cookie": f"{acc.COOKIE}={forged}"}, cookie=False)
        self.assertIsNone(body["user"])
        self.assertIn("Max-Age=0", cookie)
        old = self.s.accounts.signer.sign("session", {"s": self.uid, "e": "reader@example.com", "i": 1, "x": int(time.time()) - 5})
        self.assertEqual(self.s.call("GET", "/api/account/check", headers={"Cookie": f"{acc.COOKIE}={old}"}, cookie=False)[0], 401)

    def test_an_old_cookie_is_renewed(self):
        old = self.s.accounts.signer.sign("session", {"s": self.uid, "e": "reader@example.com",
                                                      "i": int(time.time()) - 8 * 86400, "x": int(time.time()) + 3600})
        _, body, cookie = self.s.call("GET", "/api/account/me", headers={"Cookie": f"{acc.COOKIE}={old}"}, cookie=False)
        self.assertEqual(body["user"]["email"], "reader@example.com")
        self.assertIn(f"Max-Age={acc.SESSION_DAYS * 86400}", cookie)

    def test_choices_are_kept_in_the_login_service_and_checked(self):
        self.s.sign_in("reader@example.com")
        change = {"topics": ["d:trading", "d:asset-pricing|t:forecasting"], "follows": {"journals": ["jf"], "events": ["icaif"]},
                  "reading": [{"href": "/library/paper/jryj-1/", "title": "一篇论文", "at": 1}], "feeds": ["news"], "skills": ["paper-reading"],
                  "role": "industry", "org": "某券商"}
        status, body, _ = self.s.call("POST", "/api/account/me", change)
        self.assertEqual(status, 200)
        user = body["user"]
        self.assertEqual(user["topics"], change["topics"])
        self.assertEqual(user["follows"], change["follows"])
        self.assertEqual((user["role"], user["org"]), ("industry", "某券商"))
        stored = self.s.logto.users[self.uid]["customData"]
        self.assertEqual(stored["site"]["reading"][0]["href"], "/library/paper/jryj-1/")
        self.assertEqual(stored["affiliation"], "某券商")
        for bad in ({"topics": ["d:x"] * 10}, {"topics": ["<script>"]}, {"reading": [{"href": "https://evil.example/"}]},
                    {"reading": [{"href": "//evil.example/"}]}, {"role": "admin"}, {"org": "  "}, {"language": "fr"},
                    {"follows": {"journals": ["a b"]}}):
            self.assertEqual(self.s.call("POST", "/api/account/me", bad)[0], 400, bad)
        self.assertEqual(self.s.call("POST", "/api/account/me", change, cookie=False)[0], 401)

    def test_other_sites_and_plain_forms_cannot_post(self):
        status, _, _ = self.s.call("POST", "/api/account/code", {"email": "a@example.com"}, headers={"Origin": "https://evil.example"})
        self.assertEqual(status, 403)
        req = urllib.request.Request(self.s.url + "/api/account/code", data=b"email=a@example.com", method="POST",
                                     headers={"Content-Type": "application/x-www-form-urlencoded"})
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req, timeout=5)
        self.assertEqual(ctx.exception.code, 400)

    def test_when_the_login_service_is_down_a_signed_in_reader_stays_signed_in(self):
        self.s.sign_in("reader@example.com")
        self.s.accounts.cache.clear()
        self.s.accounts.logto.token = None
        self.s.logto.down = True
        _, body, _ = self.s.call("GET", "/api/account/me")
        self.assertTrue(body["degraded"])
        self.assertEqual(body["user"]["email"], "reader@example.com")
        self.assertEqual(self.s.call("GET", "/api/account/check")[0], 204)
        status, body, _ = self.s.call("POST", "/api/account/code", {"email": "b@example.com"})
        self.assertEqual((status, body["error"]), (503, "login-service"))


class FileTests(unittest.TestCase):
    def test_a_guarded_file_leads_to_its_page_on_the_site(self):
        q = urllib.request.quote
        self.assertEqual(acc.file_page("/files/" + q("论文/某篇.pdf")), "/library/read?f=" + q("论文", safe="") + "/" + q("某篇.pdf", safe=""))
        code = "/files/" + q("资料/研报复现代码/择时/策略A/src/main.py")
        self.assertEqual(acc.file_page(code), "/library/code?d=" + "/".join(q(x, safe="") for x in ["资料", "研报复现代码", "择时", "策略A"])
                         + "&f=" + q("src", safe="") + "/" + q("main.py", safe=""))
        for odd in ("/files/../etc/passwd", "https://evil.example/files/x.pdf", "/elsewhere.pdf", "/files/journals/jf/2026-01/a-data.zip"):
            self.assertTrue(acc.file_page(odd).startswith("/library/"), odd)
        self.assertNotIn("evil", acc.file_page("//evil.example/files/x.pdf"))


class PreviewTests(unittest.TestCase):
    def test_previews_hold_what_a_guest_sees_and_how_long_the_file_is(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "files" / fp.CODE_ROOT / "择时" / "策略A"
            root.mkdir(parents=True)
            cells = [{"cell_type": "markdown", "source": ["# 说明"]}]
            for i in range(7):
                cells.append({"cell_type": "code", "source": [f"x = {i}"], "outputs": []})
            cells.insert(3, {"cell_type": "code", "source": [""], "outputs": []})  # empty: not counted
            (root / "a.ipynb").write_text(json.dumps({"cells": cells, "metadata": {}, "nbformat": 4}), encoding="utf-8")
            (root / "b.py").write_text("".join(f"line {i}\n" for i in range(100)), encoding="utf-8")
            (root / "README.md").write_text("# 公开", encoding="utf-8")
            out = Path(tmp) / "previews"
            self.assertEqual(fp.main(["--files", str(Path(tmp) / "files"), "--out", str(out)]), 0)
            nb = json.loads((out / fp.CODE_ROOT / "择时/策略A/a.ipynb.json").read_text(encoding="utf-8"))
            self.assertEqual((nb["kind"], nb["total"]), ("notebook", 7))
            kept = json.loads(nb["text"])["cells"]
            self.assertEqual(sum(c["cell_type"] == "code" and bool("".join(c["source"])) for c in kept), 4)
            py = json.loads((out / fp.CODE_ROOT / "择时/策略A/b.py.json").read_text(encoding="utf-8"))
            self.assertEqual((py["total"], len(py["text"].split("\n"))), (100, 70))
            self.assertFalse((out / fp.CODE_ROOT / "择时/策略A/README.md.json").exists())
            with self.assertRaises(SystemExit):
                fp.main(["--files", str(Path(tmp) / "files"), "--out", str(Path(tmp) / "files" / "previews")])


class WeeklyTests(unittest.TestCase):
    """The weekly digest's readers: signing in changes nothing until the reader does."""

    def setUp(self):
        self.s = Service()
        self.store = ss.Store(self.s.db)
        self.s.logto.add_user("old@example.com", role="student", affiliation="湖南大学")
        self.s.logto.add_user("pending@example.com", role="student", affiliation="湖南大学")
        self.s.logto.add_user("fresh@example.com", role="other", affiliation="个人")
        made = self.store.subscribe("old@example.com", ["d:trading"], send=True, lang="en")
        self.store.confirm(made["confirm_token"])
        self.store.subscribe("pending@example.com", ["d:derivatives"], send=True)

    def tearDown(self):
        self.s.close()

    def row(self, email):
        db = sqlite3.connect(self.s.db)
        try:
            return db.execute("SELECT status, lang, domains, source, confirmed_at FROM subscribers WHERE email=?", (email,)).fetchone()
        finally:
            db.close()

    def test_a_subscriber_sees_the_subscription_and_signing_in_changes_nothing(self):
        before = self.row("old@example.com")
        _, body, _ = self.s.sign_in("old@example.com")
        user = body["user"]
        self.assertEqual((user["weekly"], user["subscribed"], user["language"]), ("subscribed", True, "en"))
        self.assertEqual(user["topics"], ["d:trading"])  # the topics chosen when subscribing, before the account
        self.assertEqual(self.row("old@example.com"), before)

    def test_the_personal_page_changes_topics_and_language_of_the_digest(self):
        self.s.sign_in("old@example.com")
        self.s.call("POST", "/api/account/me", {"topics": ["d:fin-nlp"], "language": "zh"})
        status, lang, domains, *_ = self.row("old@example.com")
        self.assertEqual((status, lang, json.loads(domains)), ("subscribed", "zh", ["d:fin-nlp"]))

    def test_a_pending_reader_confirms_with_one_click_and_no_mail(self):
        _, body, _ = self.s.sign_in("pending@example.com")
        self.assertEqual((body["user"]["weekly"], body["user"]["subscribed"]), ("pending", False))
        self.assertEqual(self.row("pending@example.com")[0], "pending")
        _, body, _ = self.s.call("POST", "/api/account/me", {"subscribed": True})
        self.assertEqual(body["user"]["weekly"], "subscribed")
        status, _, domains, _, confirmed = self.row("pending@example.com")
        self.assertEqual((status, json.loads(domains)), ("subscribed", ["d:derivatives"]))
        self.assertTrue(confirmed)

    def test_a_reader_without_a_subscription_subscribes_and_leaves(self):
        self.s.sign_in("fresh@example.com")
        self.assertIsNone(self.row("fresh@example.com"))
        _, body, _ = self.s.call("POST", "/api/account/me", {"subscribed": True, "language": "en", "topics": ["t:pricing"], "page": "en"})
        self.assertEqual(body["user"]["weekly"], "subscribed")
        status, lang, domains, source, _ = self.row("fresh@example.com")
        self.assertEqual((status, lang, json.loads(domains), source), ("subscribed", "en", ["t:pricing"], "account"))
        self.store.db.execute("INSERT INTO clicks VALUES ('2026-w52', 'fresh@example.com', 'https://x', 'a', 'a', 1)")
        _, body, _ = self.s.call("POST", "/api/account/me", {"subscribed": False})
        self.assertEqual(body["user"]["weekly"], "unsubscribed")
        self.assertEqual(self.row("fresh@example.com")[0], "unsubscribed")
        self.assertEqual(self.store.db.execute("SELECT count(*) FROM clicks WHERE email='fresh@example.com'").fetchone()[0], 0)
        # and back again, explicitly
        _, body, _ = self.s.call("POST", "/api/account/me", {"subscribed": True})
        self.assertEqual(self.row("fresh@example.com")[0], "subscribed")


if __name__ == "__main__":
    unittest.main()
