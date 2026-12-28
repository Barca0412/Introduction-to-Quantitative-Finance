"""Keep the news data between runs in the GitHub Release `news-data` (like the paper data).

    python -m scripts.news.release restore [--site-only]
    python -m scripts.news.release guard        # prints run=true/false (for $GITHUB_OUTPUT)
    python -m scripts.news.release mark-run     # writes data/news/run.json after a good run
    python -m scripts.news.release report       # Markdown: sources that failed in the last run
    python -m scripts.news.release stage DIR    # copy the files under their release names, for upload

The workflow uploads with `gh release upload news-data <files> --clobber`. Downloads use
the public release URL, so the site build needs no token. A missing asset (the first run)
is not an error.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Dict, Optional

from . import store, weekly

TAG = os.environ.get("NEWS_RELEASE_TAG", "news-data")
REPOSITORY = os.environ.get("GITHUB_REPOSITORY", "Barca0412/Introduction-to-Quantitative-Finance")
# local file -> release asset name
ASSETS: Dict[str, str] = {
    "items.json": "news-items.json",
    "picks.json": "news-picks.json",
    "merges.json": "news-merges.json",
    "ids.json": "news-ids.json",
    "site.json": "news-site.json",
    "collect_log.jsonl": "news-collect-log.jsonl",
    "run.json": "news-run.json",
}
SITE_ASSETS = ("site.json",)
LOG_KEEP = 5000   # lines of collect_log.jsonl kept in the release


def asset_url(name: str) -> str:
    return f"https://github.com/{REPOSITORY}/releases/download/{TAG}/{name}"


def fetch(url: str) -> Optional[bytes]:
    """The body, or None for 404. Standard library only: the site build installs no extras."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "iqf-news"}), timeout=60) as response:
            return response.read()
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise


def download(name: str, target: Path, get: Callable[[str], Optional[bytes]] = fetch) -> bool:
    body = get(asset_url(name))
    if body is None:
        return False
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".tmp")
    tmp.write_bytes(body)
    tmp.replace(target)
    return True


def restore(site_only: bool = False, directory: Path = None, get: Callable[[str], Optional[bytes]] = fetch) -> Dict[str, bool]:
    directory = directory or store.NEWS_DIR
    files = SITE_ASSETS if site_only else tuple(ASSETS)
    return {local: download(ASSETS[local], directory / local, get) for local in files}


def today_cst() -> str:
    return datetime.now(weekly.CST).date().isoformat()


def already_ran(run: Optional[dict], today: str) -> bool:
    return bool(run) and run.get("day") == today


def trim_log(path: Path, keep: int = LOG_KEEP) -> None:
    if path.exists():
        lines = path.read_text(encoding="utf-8").splitlines()[-keep:]
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def failed_sources(log_path: Path) -> list:
    """Rows of the last run in collect_log.jsonl that failed."""
    if not log_path.exists():
        return []
    rows = [json.loads(line) for line in log_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    if not rows:
        return []
    last = rows[-1]["run_at"]
    return [r for r in rows if r["run_at"] == last and not r.get("ok")]


def report(log_path: Path) -> str:
    failed = failed_sources(log_path)
    if not failed:
        return "\n**All sources answered.**\n"
    lines = ["", f"**{len(failed)} source(s) failed** (the others are unaffected):", ""]
    lines += [f"- `{r['source_id']}`: {r.get('error', '')}" for r in failed]
    return "\n".join(lines) + "\n"


def stage(directory: Path, target: Path) -> list:
    target.mkdir(parents=True, exist_ok=True)
    copied = []
    for local, name in ASSETS.items():
        if (directory / local).exists():
            shutil.copyfile(directory / local, target / name)
            copied.append(name)
    return copied


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("restore", "guard", "mark-run", "report", "stage"))
    parser.add_argument("target", nargs="?", help="stage: the folder to copy into")
    parser.add_argument("--site-only", action="store_true", help="restore only site.json (the site build)")
    args = parser.parse_args(argv)
    run_file = store.NEWS_DIR / "run.json"
    if args.command == "restore":
        got = restore(args.site_only)
        print("restored: " + (", ".join(k for k, ok in got.items() if ok) or "nothing (first run?)"))
    elif args.command == "report":
        print(report(store.LOG_FILE))
    elif args.command == "stage":
        if not args.target:
            parser.error("stage needs a target folder")
        print("staged: " + ", ".join(stage(store.NEWS_DIR, Path(args.target))))
    elif args.command == "guard":
        ok = download(ASSETS["run.json"], run_file)
        run = json.loads(run_file.read_text(encoding="utf-8")) if ok else None
        done = already_ran(run, today_cst())
        print(f"run={'false' if done else 'true'}")
        print(f"news already collected today ({today_cst()}, Beijing)" if done else "no run today yet", file=sys.stderr)
    else:
        trim_log(store.LOG_FILE)
        run_file.parent.mkdir(parents=True, exist_ok=True)
        run_file.write_text(json.dumps({"day": today_cst(), "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}) + "\n",
                            encoding="utf-8")
        print(f"marked {today_cst()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
