"""Tests for admin_server.py: python3 -m unittest scripts/site/admin/test_admin_server.py"""
from __future__ import annotations

import http.client
import json
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import admin_server as a  # noqa: E402

PASSWORD = "a-long-test-password"


class Passwords(unittest.TestCase):
    def test_hash_round_trip(self):
        stored = a.hash_password(PASSWORD, rounds=1000)
        self.assertTrue(stored.startswith("pbkdf2_sha256$1000$"))
        self.assertTrue(a.check_password(PASSWORD, stored))
        self.assertFalse(a.check_password(PASSWORD + "x", stored))
        self.assertNotEqual(stored, a.hash_password(PASSWORD, rounds=1000))  # salted

    def test_bad_stored_values_never_match(self):
        for stored in ("", "plain", "scrypt$1$2$3", "pbkdf2_sha256$x$y$z"):
            self.assertFalse(a.check_password(PASSWORD, stored))


class LockoutRules(unittest.TestCase):
    def test_per_address_and_global(self):
        lock = a.Lockout()
        for _ in range(a.FAIL_PER_ADDRESS):
            self.assertFalse(lock.blocked("1.1.1.1", now=100))
            lock.fail("1.1.1.1", now=100)
        self.assertTrue(lock.blocked("1.1.1.1", now=100))
        self.assertFalse(lock.blocked("2.2.2.2", now=100))
        self.assertFalse(lock.blocked("1.1.1.1", now=100 + a.FAIL_WINDOW + 1))
        lock = a.Lockout()
        for i in range(a.FAIL_GLOBAL):
            lock.fail(f"10.0.0.{i}", now=100)
        self.assertTrue(lock.blocked("9.9.9.9", now=100))


class Server(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        Path(self.dir.name, "snapshot.json").write_text(json.dumps({"version": 1, "subscribe": {"counts": {"pending": 1}}}))
        self.cfg = dict(a.DEFAULTS, DATA_DIR=self.dir.name, PASSWORD_HASH=a.hash_password(PASSWORD, rounds=1000),
                        SECURE_COOKIE="1", FEISHU_FROM=str(Path(self.dir.name) / "none.env"))
        self.notices = []
        patches = [mock.patch.object(a, "feishu_notify", lambda cfg, text: self.notices.append(text)),
                   mock.patch.object(a.time, "sleep", lambda s: None)]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), a.make_handler(self.cfg, a.Sessions(), a.Lockout()))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.dir.cleanup()

    def req(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.server.server_address[1], timeout=5)
        h = {"Content-Type": "application/json"} if body is not None else {}
        h.update(headers or {})
        conn.request(method, path, json.dumps(body) if body is not None else None, h)
        r = conn.getresponse()
        data = r.read()
        conn.close()
        return r, data

    def login(self, password=PASSWORD, ip="203.0.113.5"):
        return self.req("POST", "/admin/api/login", {"password": password}, {"X-Real-IP": ip})

    def test_snapshot_needs_login(self):
        r, body = self.req("GET", "/admin/api/snapshot")
        self.assertEqual(r.status, 401)
        self.assertNotIn(b"pending", body)

    def test_login_cookie_and_snapshot(self):
        r, _ = self.login()
        self.assertEqual(r.status, 200)
        cookie = r.getheader("Set-Cookie")
        for part in ("HttpOnly", "SameSite=Strict", "Secure", "Path=/admin/", f"Max-Age={a.SESSION_SECONDS}"):
            self.assertIn(part, cookie)
        token = cookie.split(";")[0]
        r, body = self.req("GET", "/admin/api/snapshot", headers={"Cookie": token})
        self.assertEqual(r.status, 200)
        self.assertEqual(json.loads(body)["subscribe"]["counts"]["pending"], 1)
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        self.assertIn("noindex", r.getheader("X-Robots-Tag"))
        # logging out ends the session on the server, not only in the browser
        self.req("POST", "/admin/api/logout", headers={"Cookie": token})
        r, _ = self.req("GET", "/admin/api/snapshot", headers={"Cookie": token})
        self.assertEqual(r.status, 401)

    def test_made_up_cookie_is_refused(self):
        r, _ = self.req("GET", "/admin/api/snapshot", headers={"Cookie": "iqf_admin=forged"})
        self.assertEqual(r.status, 401)

    def test_wrong_password_locks_the_address_and_notifies(self):
        for _ in range(a.FAIL_PER_ADDRESS):
            r, _ = self.login("wrong")
            self.assertEqual(r.status, 401)
        r, _ = self.login()  # even the right password waits now
        self.assertEqual(r.status, 429)
        r, _ = self.login(ip="198.51.100.7")  # another address still can
        self.assertEqual(r.status, 200)
        self.assertEqual(len(self.notices), 1)
        self.assertNotIn("wrong", self.notices[0])  # the tried password is never sent anywhere

    def test_cross_site_post_is_refused(self):
        r, _ = self.req("POST", "/admin/api/login", {"password": PASSWORD}, {"Origin": "https://evil.example", "Host": "quant.hfthnu.com"})
        self.assertEqual(r.status, 403)
        r, _ = self.req("POST", "/admin/api/login", {"password": PASSWORD}, {"Origin": "https://quant.hfthnu.com", "Host": "quant.hfthnu.com"})
        self.assertEqual(r.status, 200)

    def test_readers_need_login_and_come_from_the_account_service_with_the_key(self):
        r, _ = self.req("GET", "/admin/api/readers")
        self.assertEqual(r.status, 401)
        token = self.login()[0].getheader("Set-Cookie").split(";")[0]
        # no key file yet: says so, asks nobody
        with mock.patch.object(a.urllib.request, "urlopen") as opened:
            r, body = self.req("GET", "/admin/api/readers", headers={"Cookie": token})
            self.assertEqual(r.status, 503)
            self.assertEqual(json.loads(body)["error"], "no_key")
            opened.assert_not_called()
        key = Path(self.dir.name, "dashboard.key")
        key.write_text("k" * 40 + "\n")
        self.cfg["DASHBOARD_KEY_FILE"] = str(key)
        sent = {}

        class Answer:
            status = 200

            def __init__(self, req):
                if req.full_url == a.DEFAULTS["FILES_QUOTA_URL"]:
                    raise OSError("connection refused")  # an MCP service without the counts: the page goes on without them
                sent["key"] = req.get_header("X-dashboard-key")
                sent["url"] = req.full_url

            def read(self, n=-1):
                return json.dumps({"accounts": 3, "readers": []}).encode()

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

        with mock.patch.object(a.urllib.request, "urlopen", lambda req, timeout: Answer(req)):
            r, body = self.req("GET", "/admin/api/readers", headers={"Cookie": token})
        self.assertEqual(r.status, 200)
        self.assertEqual(json.loads(body)["accounts"], 3)
        self.assertEqual(sent["key"], "k" * 40)
        self.assertEqual(sent["url"], a.DEFAULTS["ACCOUNT_READERS_URL"])
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        # nothing about readers is written next to the snapshot
        self.assertEqual(sorted(p.name for p in Path(self.dir.name).iterdir()), ["dashboard.key", "snapshot.json"])

    def test_readers_get_todays_downloads_and_reads_from_the_mcp_service(self):
        token = self.login()[0].getheader("Set-Cookie").split(";")[0]
        key = Path(self.dir.name, "dashboard.key")
        key.write_text("k" * 40)
        self.cfg["DASHBOARD_KEY_FILE"] = str(key)
        today = {"day": "2026-12-31", "download_per_day": 30, "read_per_day": 100, "accounts": {"u1": {"downloads": 30, "reads": 4}}}
        asked = []

        class Answer:
            status = 200

            def __init__(self, req):
                asked.append((req.full_url, req.get_header("X-dashboard-key")))
                self.body = today if req.full_url == a.DEFAULTS["FILES_QUOTA_URL"] else {"accounts": 1, "readers": [{"id": "u1"}]}

            def read(self, n=-1):
                return json.dumps(self.body).encode()

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

        with mock.patch.object(a.urllib.request, "urlopen", lambda req, timeout: Answer(req)):
            r, body = self.req("GET", "/admin/api/readers", headers={"Cookie": token})
        self.assertEqual(r.status, 200)
        self.assertEqual(json.loads(body)["files_today"], today)
        # the key goes to the account service only, never to the local service
        self.assertEqual(asked, [(a.DEFAULTS["ACCOUNT_READERS_URL"], "k" * 40), (a.DEFAULTS["FILES_QUOTA_URL"], None)])

    def test_readers_when_the_account_service_refuses_or_is_down(self):
        token = self.login()[0].getheader("Set-Cookie").split(";")[0]
        key = Path(self.dir.name, "dashboard.key")
        key.write_text("k" * 40)
        self.cfg["DASHBOARD_KEY_FILE"] = str(key)
        import io
        refused = a.urllib.error.HTTPError("u", 403, "Forbidden", {}, io.BytesIO(b'{"error":"bad_key"}'))
        for fail, error in ((refused, "bad_key"), (OSError("timed out"), "unreachable")):
            def boom(req, timeout, fail=fail):
                raise fail
            with mock.patch.object(a.urllib.request, "urlopen", boom):
                r, body = self.req("GET", "/admin/api/readers", headers={"Cookie": token})
            self.assertEqual(r.status, 502)
            self.assertEqual(json.loads(body)["error"], error)

    def test_missing_snapshot(self):
        Path(self.dir.name, "snapshot.json").unlink()
        token = self.login()[0].getheader("Set-Cookie").split(";")[0]
        r, body = self.req("GET", "/admin/api/snapshot", headers={"Cookie": token})
        self.assertEqual(r.status, 503)
        self.assertIn("collect.py", json.loads(body)["message"])

    def test_no_password_set(self):
        self.cfg["PASSWORD_HASH"] = ""
        r, _ = self.login()
        self.assertEqual(r.status, 503)

    def test_static_files_and_traversal(self):
        r, body = self.req("GET", "/admin/")
        self.assertEqual(r.status, 200)
        self.assertIn(b"login-form", body)
        self.assertIn("default-src 'self'", r.getheader("Content-Security-Policy"))
        r, _ = self.req("GET", "/admin/static/app.js")
        self.assertEqual(r.status, 200)
        for bad in ("/admin/static/../admin_server.py", "/admin/static/%2e%2e/config.env", "/admin/static/../../subscribe/config.env"):
            r, _ = self.req("GET", bad)
            self.assertEqual(r.status, 404, bad)
        r, _ = self.req("GET", "/admin")
        self.assertEqual(r.status, 301)

    def test_big_body_is_refused(self):
        r, _ = self.req("POST", "/admin/api/login", {"password": "x" * (a.MAX_BODY + 10)})
        self.assertEqual(r.status, 413)


if __name__ == "__main__":
    unittest.main()
