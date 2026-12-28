"""python3 -m unittest scripts.site.test_cdn_refresh -v"""

import io
import json
import re
import tempfile
import threading
import unittest
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

from scripts.site import cdn_refresh as cdn

RealClient = cdn.Client  # some tests replace cdn.Client
ROOT = Path(__file__).resolve().parents[2]
SECRETS = {"TENCENT_CDN_SECRET_ID": "test-id", "TENCENT_CDN_SECRET_KEY": "test-secret-key"}


class FakeApi:
    """Answers each action from a list (the last answer repeats) and records what was asked."""

    def __init__(self, **answers):
        self.answers, self.calls = {k: list(v) for k, v in answers.items()}, []
        api = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                action = self.headers["X-TC-Action"]
                body = self.rfile.read(int(self.headers["Content-Length"]))
                expected = cdn.authorization("test-id", "test-secret-key", body, int(self.headers["X-TC-Timestamp"]))
                assert self.headers["Authorization"] == expected and self.headers["Host"] == cdn.API_HOST
                api.calls.append((action, json.loads(body)))
                queue = api.answers[action]
                answer = queue.pop(0) if len(queue) > 1 else queue[0]
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps({"Response": {"RequestId": "r1", **answer}}).encode())

            def log_message(self, *args):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def client(self, *_):
        return RealClient("test-id", "test-secret-key", f"http://127.0.0.1:{self.server.server_port}", pause=0)

    def close(self):
        self.server.shutdown()
        self.server.server_close()


def error(code):
    return {"Error": {"Code": code, "Message": "SecretId test-id SecretKey test-secret-key"}}


class CdnRefreshTest(unittest.TestCase):
    def api(self, **answers):
        api = FakeApi(**answers)
        self.addCleanup(api.close)
        return api

    def site(self, papers=0):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        site = Path(folder.name)
        for path in ["/", "/en/", "/arxiv/papers", *(f"/en/arxiv/paper/26{i // 1000 + 10}.{i:05d}/" for i in range(papers))]:
            file = cdn.page_file(site, path)
            file.parent.mkdir(parents=True, exist_ok=True)
            own = f'<script src="/assets/only-{path.strip("/").replace("/", "-")}.js"></script>'
            file.write_text(f'<link rel="stylesheet" href="/assets/style.css">{own}')
        return site

    def run_main(self, argv, env, api=None):
        out = io.StringIO()
        with mock.patch.dict("os.environ", env, clear=True), redirect_stdout(out):
            with mock.patch.object(cdn, "Client", api.client if api else mock.Mock(side_effect=AssertionError("no call expected"))):
                return cdn.main(argv), out.getvalue()

    def test_signature_matches_the_official_sdk(self):
        # Signature computed with sign_tc3 from tencentcloud-sdk-python for the same request.
        value = cdn.authorization("test-id", "test-secret-key", b'{"Paths": ["https://cdn.example.test/"]}', 1798502400)
        self.assertEqual(value, "TC3-HMAC-SHA256 Credential=test-id/2026-12-29/cdn/tc3_request, SignedHeaders=content-type;host, "
                                "Signature=c090b438fc7047cd0d070f90756e59793c9123641ca9da90733597336b1de7cd")

    def test_nothing_happens_without_a_domain(self):
        for argv in (["purge"], ["prewarm", "missing"]):
            code, out = self.run_main(argv, {})
            self.assertEqual(code, 0)
            self.assertIn("skipped", out)

    def test_purge_uses_one_directory_and_waits(self):
        api = self.api(PurgePathCache=[{"TaskId": "t1"}],
                       DescribePurgeTasks=[{"PurgeLogs": []}, {"PurgeLogs": [{"Status": "process"}]}, {"PurgeLogs": [{"Status": "done"}]}])
        with redirect_stdout(io.StringIO()):
            cdn.purge(api.client(), "cdn.example.test", every=0)
        self.assertEqual(api.calls[0], ("PurgePathCache", {"Paths": ["https://cdn.example.test/"], "FlushType": "flush", "Area": "overseas"}))
        self.assertEqual([name for name, _ in api.calls[1:]], ["DescribePurgeTasks"] * 3)

    def test_purge_that_never_finishes_is_an_error(self):
        api = self.api(PurgePathCache=[{"TaskId": "t1"}], DescribePurgeTasks=[{"PurgeLogs": [{"Status": "process"}]}])
        with redirect_stdout(io.StringIO()), self.assertRaisesRegex(cdn.CdnError, "not finished"):
            cdn.purge(api.client(), "cdn.example.test", wait=0, every=0)

    def test_failed_purge_stops_the_live_site_only(self):
        for host, expected in (("www.example.test", 1), ("cdn-test.example.test", 0)):
            api = self.api(PurgePathCache=[error("AuthFailure.UnauthorizedOperation")])
            code, out = self.run_main(["purge"], {**SECRETS, "CDN_DOMAIN": host, "SITE_URL": "https://www.example.test"}, api)
            self.assertEqual(code, expected, out)
            self.assertEqual(len(api.calls), 1, "a refused request is not repeated")
            self.assertIn("AuthFailure.UnauthorizedOperation", out)
            self.assertNotIn("test-id", out)
            self.assertNotIn("test-secret-key", out)

    def test_missing_secrets_are_reported(self):
        code, out = self.run_main(["purge"], {"CDN_DOMAIN": "www.example.test", "SITE_URL": "https://www.example.test"})
        self.assertEqual(code, 1)
        self.assertIn("missing", out)

    def test_temporary_errors_are_tried_again(self):
        api = self.api(DescribePushQuota=[error("InternalError"), {"UrlPush": []}])
        self.assertEqual(api.client().call("DescribePushQuota", {})["UrlPush"], [])
        self.assertEqual(len(api.calls), 2)

    def test_pages_to_warm(self):
        site = self.site(papers=300)
        paths = cdn.pages_to_warm(site)
        self.assertEqual(len(paths), cdn.MAX_URLS)
        self.assertEqual(paths[:4], ["/assets/style.css", "/", "/en/", "/arxiv/papers"])
        self.assertEqual(paths[4], "/en/arxiv/paper/2610.00299/", "newest paper first")
        self.assertFalse([p for p in paths if "only-" in p], "a file one page needs is not worth the quota")

    def test_prewarm_stays_within_the_quota_and_off_the_edge(self):
        site = self.site(papers=300)
        quotas = lambda left: [{"UrlPush": [{"Area": "mainland", "Batch": 500, "Available": 1000}, {"Area": "overseas", "Batch": 60, "Available": left}]}]
        for left, sizes in ((1000, [60, 60, 30]), (100, [50]), (1, [])):
            api = self.api(DescribePushQuota=quotas(left), PushUrlsCache=[{"TaskId": "p1"}])
            with redirect_stdout(io.StringIO()):
                cdn.prewarm(api.client(), "cdn.example.test", site)
            pushes = [params for name, params in api.calls if name == "PushUrlsCache"]
            self.assertEqual([len(p["Urls"]) for p in pushes], sizes)
            for push in pushes:
                self.assertEqual((push["Area"], push["Layer"]), ("overseas", "middle"), "edge prewarming is billed per node")
                self.assertTrue(all(url.startswith("https://cdn.example.test/") for url in push["Urls"]))

    def test_every_workflow_that_deploys_passes_the_secrets(self):
        callers = 0
        for file in (ROOT / ".github/workflows").glob("*.yml"):
            text = file.read_text(encoding="utf-8")
            for job in re.split(r"\n(?=  [\w-]+:\n)", text):
                if "uses: ./.github/workflows/deploy-site.yml" in job:
                    callers += 1
                    for name in SECRETS:
                        self.assertIn(f"{name}: ${{{{ secrets.{name} }}}}", job, file.name)
        self.assertGreaterEqual(callers, 3)

    def test_purge_runs_between_upload_and_verification(self):
        script = (ROOT / "scripts/site/deploy_server.sh").read_text(encoding="utf-8")
        order = [script.index(part) for part in ("rsync -az ", "cdn_refresh.py purge", "verify_deployment.py")]
        self.assertEqual(order, sorted(order))


if __name__ == "__main__":
    unittest.main()
