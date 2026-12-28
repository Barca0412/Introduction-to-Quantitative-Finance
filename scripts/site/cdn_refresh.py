"""Keep the Tencent Cloud CDN (outside mainland China) in step with a deployment.

  python3 scripts/site/cdn_refresh.py purge                       # drop the old pages, wait until done
  python3 scripts/site/cdn_refresh.py prewarm <site dir> [--dry-run]  # load the likely entry pages

Why: a deployment deletes the old /assets/, so a page still cached at the CDN may ask for files
that no longer exist. Purging after every deployment is what allows pages to be cached for a day.
Prewarming then saves the first reader of each page the trip to the server in Guangzhou.

Configuration (all from the environment):
  CDN_DOMAIN             repository variable, e.g. quant.hfthnu.com. Empty: the CDN is not in use,
                         both commands print one line and do nothing.
  TENCENT_CDN_SECRET_ID, TENCENT_CDN_SECRET_KEY   repository secrets of a sub-account that may only
                         purge and prewarm. Never printed.
  SITE_URL               the public site. When CDN_DOMAIN is its host, a failed purge fails the
                         deployment (readers would get old pages); for a test domain it only warns.

Facts below come from Tencent's own SDK (cdn/v20180606/models.py) and API pages, read 2026-12-29:
  - purge: 100 directories a day, so each deployment uses exactly one, the site root;
    FlushType "flush" re-checks files with the server instead of downloading the unchanged PDFs again.
  - prewarm: 1000 URLs a day outside the mainland, 500 per request.
  - prewarm outside the mainland goes to every edge node by default and that traffic is billed;
    Layer "middle" stops at the regional layer.
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

API_HOST = "cdn.tencentcloudapi.com"
API_VERSION = "2018-06-06"
AREA = "overseas"
MAX_URLS = 150  # per deployment; about eight deployments a day fit in the daily 1000
BATCH = 500

# Where readers outside mainland China start (Umami, 30 days to 2026-12-29), without the language prefix.
# The newest paper pages fill the rest.
ENTRY_PAGES = [
    "/", "/arxiv/", "/library/", "/arxiv/papers", "/library/read", "/arxiv/read", "/agent/", "/atlas/",
    "/library/papers", "/library/conferences", "/library/opensource", "/library/scholars", "/library/session",
    "/library/reports", "/tutorials/", "/resources/", "/arxiv/trends", "/arxiv/people", "/arxiv/nber",
    "/news/", "/capital/", "/industry/", "/regulation/", "/events/", "/research/", "/open/", "/about", "/contact",
]
ZH_ONLY = ["/tutorials/01-capm-beta/", "/tutorials/02-size-value-effects/", "/weekly/"]


class CdnError(RuntimeError):
    pass


def authorization(secret_id: str, secret_key: str, payload: bytes, timestamp: int, host: str = API_HOST) -> str:
    """TC3-HMAC-SHA256, signing content-type and host (as the official SDK does)."""
    date = datetime.fromtimestamp(timestamp, timezone.utc).strftime("%Y-%m-%d")
    signed = "content-type;host"
    canonical = "\n".join(["POST", "/", "", f"content-type:application/json\nhost:{host}\n", signed, hashlib.sha256(payload).hexdigest()])
    scope = f"{date}/cdn/tc3_request"
    to_sign = "\n".join(["TC3-HMAC-SHA256", str(timestamp), scope, hashlib.sha256(canonical.encode()).hexdigest()])
    key = ("TC3" + secret_key).encode()
    for part in (date, "cdn", "tc3_request"):
        key = hmac.new(key, part.encode(), hashlib.sha256).digest()
    signature = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
    return f"TC3-HMAC-SHA256 Credential={secret_id}/{scope}, SignedHeaders={signed}, Signature={signature}"


class Client:
    def __init__(self, secret_id: str, secret_key: str, endpoint: str = f"https://{API_HOST}", tries: int = 3, pause: float = 5):
        self._id, self._key = secret_id, secret_key
        self.endpoint, self.tries, self.pause = endpoint, tries, pause

    def call(self, action: str, params: dict) -> dict:
        payload = json.dumps(params).encode()
        for attempt in range(1, self.tries + 1):
            now = int(time.time())
            request = urllib.request.Request(self.endpoint, data=payload, method="POST", headers={
                "Content-Type": "application/json", "Host": API_HOST, "X-TC-Action": action,
                "X-TC-Version": API_VERSION, "X-TC-Timestamp": str(now),
                "Authorization": authorization(self._id, self._key, payload, now),
            })
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    body = json.loads(response.read())["Response"]
            except (urllib.error.URLError, OSError, ValueError, KeyError, TypeError):
                problem, final = "no usable answer from the API", False
            else:
                error = body.get("Error")
                if not error:
                    return body
                # Only the code: the message may repeat the request, credentials included.
                code = str(error.get("Code", "unknown"))
                problem = f"{code} (request {body.get('RequestId', '?')})"
                final = not code.startswith(("InternalError", "RequestLimitExceeded"))
            if final or attempt == self.tries:
                raise CdnError(f"{action}: {problem}")
            time.sleep(self.pause)
        raise AssertionError("unreachable")


def purge(client: Client, domain: str, wait: float = 300, every: float = 5) -> None:
    task = client.call("PurgePathCache", {"Paths": [f"https://{domain}/"], "FlushType": "flush", "Area": AREA})["TaskId"]
    print(f"CDN purge submitted for https://{domain}/")
    deadline = time.monotonic() + wait
    while True:
        logs = client.call("DescribePurgeTasks", {"TaskId": task}).get("PurgeLogs") or []
        states = {log.get("Status") for log in logs}
        if "fail" in states:
            raise CdnError("the purge task failed")
        if states == {"done"}:
            print("CDN purge done")
            return
        if time.monotonic() >= deadline:
            raise CdnError(f"the purge task was not finished after {wait:.0f} seconds")
        time.sleep(every)


def page_file(site: Path, path: str) -> Path:
    return site / (path.lstrip("/") + ("index.html" if path.endswith("/") else ".html"))


def pages_to_warm(site: Path, limit: int = MAX_URLS) -> list[str]:
    """Shared scripts and styles, entry pages in both languages, then the newest papers."""
    entries = [prefix + path for path in ENTRY_PAGES for prefix in ("", "/en")] + ZH_ONLY
    papers = site / "en/arxiv/paper"
    names = [d.name for d in papers.iterdir() if re.match(r"\d{4}\.\d+$", d.name)] if papers.is_dir() else []
    # arXiv ids sort by date. English first: that is where most overseas readers of papers start.
    newest = [f"/en/arxiv/paper/{name}/" for name in sorted(names, reverse=True)]
    pages = [path for path in entries + newest if page_file(site, path).is_file()][:limit]
    used: Counter[str] = Counter()
    for path in pages:
        html = page_file(site, path).read_text(encoding="utf-8")
        used.update(set(re.findall(r'(?:src|href)="(/assets/[^"?#]+\.(?:js|css|woff2))"', html)))
    # Files at least half of these pages need, so the count stays small.
    shared = sorted(name for name, count in used.items() if count * 2 >= len(pages))
    return (shared + pages)[:limit]


def prewarm(client: Client, domain: str, site: Path) -> None:
    quota = next((q for q in client.call("DescribePushQuota", {}).get("UrlPush") or [] if q.get("Area") == AREA), None)
    if quota is None:
        raise CdnError("no prewarm quota reported for this area")
    available = int(quota.get("Available") or 0)
    # Never more than half of what is left, so a busy day still leaves some for the later deployments.
    paths = pages_to_warm(site, min(MAX_URLS, available // 2))
    if not paths:
        print(f"CDN prewarm: skipped, {available} URLs left today")
        return
    batch = min(BATCH, int(quota.get("Batch") or BATCH))
    for start in range(0, len(paths), batch):
        client.call("PushUrlsCache", {"Urls": [f"https://{domain}{path}" for path in paths[start:start + batch]], "Area": AREA, "Layer": "middle"})
    print(f"CDN prewarm: {len(paths)} URLs submitted, {available - len(paths)} left today")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Purge or prewarm the CDN after a deployment")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("purge")
    warm = commands.add_parser("prewarm")
    warm.add_argument("site", type=Path)
    warm.add_argument("--dry-run", action="store_true", help="print the paths, call nothing")
    args = parser.parse_args(argv)
    if args.command == "prewarm" and args.dry_run:
        print("\n".join(pages_to_warm(args.site)))
        return 0
    domain = os.environ.get("CDN_DOMAIN", "").strip()
    if not domain:
        print(f"CDN {args.command}: skipped, CDN_DOMAIN is not set")
        return 0
    live = domain == urlsplit(os.environ.get("SITE_URL", "")).hostname
    try:
        if not re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+", domain):
            raise CdnError("CDN_DOMAIN is not a domain name")
        secret_id, secret_key = os.environ.get("TENCENT_CDN_SECRET_ID", ""), os.environ.get("TENCENT_CDN_SECRET_KEY", "")
        if not (secret_id and secret_key):
            raise CdnError("CDN_DOMAIN is set but TENCENT_CDN_SECRET_ID or TENCENT_CDN_SECRET_KEY is missing")
        client = Client(secret_id, secret_key)
        purge(client, domain) if args.command == "purge" else prewarm(client, domain, args.site)
    except CdnError as error:
        # A missed prewarm only makes the first visit slower; a missed purge leaves old pages up.
        serious = live and args.command == "purge"
        print(f"::{'error' if serious else 'warning'} title=CDN {args.command}::{error}")
        return 1 if serious else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
