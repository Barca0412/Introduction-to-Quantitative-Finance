#!/usr/bin/env python3
"""After a deployment: does the live site answer as it must, seen from outside?

    python3 scripts/site/check_live.py                          # the live site
    python3 scripts/site/check_live.py --commit <sha>           # and that this build is what is live
    python3 scripts/site/check_live.py --base https://host      # a test site

A handful of anonymous requests (one byte of each file), signs in nowhere, changes nothing:
  the home page                       200, and it is the site's own page
  build-info.json                     the commit just published (with --commit)
  the sign-in state, signed out       200 {"user": null}
  the Agent's index                   200, JSON with a version (a different version from the
                                      repository's is reported, not failed: the Agent is released apart)
  the data snapshot's catalogue       200; its guarded parts answer 403, one open part 200 or 206
  the files behind the sign-in        scripts/site/account/check_files_guard.py, all of it

Exit status 1 when anything is not as it must be; every line says what was asked and what came back.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
UA = "iqf-live-check/1"
GUARDED_PARTS = ("journal_papers-", "studies-")   # scripts/site/nginx-data-guard.conf


def ask(url: str, one_byte: bool = False, timeout: float = 30.0) -> tuple[int, bytes]:
    headers = {"User-Agent": UA, "Accept": "*/*", "Cache-Control": "no-cache", **({"Range": "bytes=0-0"} if one_byte else {})}
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as response:
            return response.status, response.read(4_000_000)
    except urllib.error.HTTPError as error:
        return error.code, b""
    except (urllib.error.URLError, OSError):
        return 0, b""


def parts_of(catalog: dict) -> list[str]:
    """Every file the catalogue names."""
    found = []
    def walk(node):
        if isinstance(node, dict):
            if isinstance(node.get("file"), str):
                found.append(node["file"])
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)
    walk(catalog)
    return found


def checks(base: str, commit: str | None, repo_version: str | None, get=ask) -> list[tuple[bool, str]]:
    out: list[tuple[bool, str]] = []
    note = lambda ok, text: out.append((ok, text))

    status, body = get(base + "/")
    note(status == 200 and b"<html" in body[:2000].lower(), f"home page: {status}")

    status, body = get(base + "/build-info.json?check=" + str(time.time_ns()))   # past any cache in front of the site
    try:
        live = json.loads(body).get("commit") if status == 200 else None
    except ValueError:
        live = None
    if commit:
        note(live == commit, f"build-info.json: live {str(live)[:8]}, published {commit[:8]}")
    else:
        note(bool(live), f"build-info.json: {status}, commit {str(live)[:8]}")

    status, body = get(base + "/account/api/me")
    try:
        signed_out = status == 200 and json.loads(body) == {"user": None}
    except ValueError:
        signed_out = False
    note(signed_out, f"sign-in state without a cookie: {status}")

    status, body = get(base + "/api/v1/")
    try:
        version = json.loads(body).get("version") if status == 200 else None
    except ValueError:
        version = None
    note(bool(version), f"Agent index: {status}, version {version}")
    if version and repo_version and version != repo_version:
        out.append((True, f"note: the live Agent is {version}, the repository has {repo_version} (released apart from the site)"))

    status, body = get(base + "/data/v1/catalog.json")
    try:
        files = parts_of(json.loads(body)) if status == 200 else []
    except ValueError:
        files = []
    note(bool(files), f"data catalogue: {status}, {len(files)} files")
    guarded = [f for f in files if f.startswith(GUARDED_PARTS)]
    leaked = [f for f in guarded if get(base + "/data/v1/" + f, True)[0] != 403]
    note(not leaked, f"guarded data parts: {len(guarded)} asked, {len(leaked)} not refused" + (": " + ", ".join(f[:24] for f in leaked[:3]) if leaked else ""))
    open_part = next((f for f in files if not f.startswith(GUARDED_PARTS)), None)
    if open_part:
        status, _ = get(base + "/data/v1/" + open_part, True)
        note(status in (200, 206), f"an open data part: {status}")
    return out


def files_guard(base: str, tries: int = 2, pause: float = 20.0) -> tuple[bool, str]:
    """The guard's own check. Right after a deployment one request may time out, so it gets a second try."""
    script = ROOT / "scripts" / "site" / "account" / "check_files_guard.py"
    for attempt in range(tries):
        done = subprocess.run([sys.executable, str(script), "--base", base], capture_output=True, text=True, timeout=300)
        if done.returncode == 0:
            return True, "files behind the sign-in: as they must be"
        if attempt + 1 < tries:
            time.sleep(pause)
    return False, "files behind the sign-in: NOT as they must be\n" + (done.stdout + done.stderr).strip()[-1500:]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", default="https://quant.hfthnu.com")
    parser.add_argument("--commit")
    parser.add_argument("--skip-files", action="store_true", help="leave out check_files_guard.py")
    args = parser.parse_args()
    base = args.base.rstrip("/")
    try:
        repo_version = json.loads((ROOT / "agent" / "package.json").read_text(encoding="utf-8")).get("version")
    except (OSError, ValueError):
        repo_version = None
    results = checks(base, args.commit, repo_version)
    if not args.skip_files:
        results.append(files_guard(base))
    for ok, text in results:
        print(("ok    " if ok else "FAIL  ") + text)
    failed = [text for ok, text in results if not ok]
    if failed:
        raise SystemExit(f"{len(failed)} of {len(results)} checks failed on {base}")
    print(f"all {len(results)} checks passed on {base}")


if __name__ == "__main__":
    main()
