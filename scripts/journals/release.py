"""Keep the journal paper data between runs in the GitHub Release `journals-data`.

    python -m scripts.journals.release restore [--site-only]
    python -m scripts.journals.release stage DIR    # copy the files under their release names, for upload

The workflow uploads with `gh release upload journals-data <files> --clobber`. Downloads use the
public release URL, so the site build needs no token. A missing asset (the first run) is not an
error. Standard library only: the site build installs no extras.
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
from pathlib import Path

import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]


def fetch(url: str):
    """The body, or None for 404."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "iqf-journals"}), timeout=60) as response:
            return response.read()
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise

DATA_DIR = ROOT / "data" / "journals"
TAG = os.environ.get("JOURNALS_RELEASE_TAG", "journals-data")
REPOSITORY = os.environ.get("GITHUB_REPOSITORY", "Barca0412/Introduction-to-Quantitative-Finance")
# local file -> release asset name
ASSETS = {"items.json": "journals-items.json", "site.json": "journals-site.json",
          "detail.json": "journals-detail.json", "authors.json": "journals-authors.json",
          "authors-report.json": "journals-authors-report.json", "files.json": "journals-files.json",
          "collect_log.jsonl": "journals-collect-log.jsonl",
          # who funded each paper and where it was presented (recognition.py), read once and kept apart from items.json
          "recognition.json": "journals-recognition.json"}
SITE_ASSETS = ("site.json", "detail.json", "authors.json")
LOG_KEEP = 3000


def restore(site_only: bool = False, directory: Path = DATA_DIR, get=fetch) -> dict:
    directory.mkdir(parents=True, exist_ok=True)
    got = {}
    for local in (SITE_ASSETS if site_only else tuple(ASSETS)):
        body = get(f"https://github.com/{REPOSITORY}/releases/download/{TAG}/{ASSETS[local]}")
        if body is not None:
            (directory / local).write_bytes(body)
        got[local] = body is not None
    return got


def stage(directory: Path, target: Path) -> list:
    log = directory / "collect_log.jsonl"
    if log.exists():
        lines = log.read_text(encoding="utf-8").splitlines()[-LOG_KEEP:]
        log.write_text("\n".join(lines) + "\n", encoding="utf-8")
    target.mkdir(parents=True, exist_ok=True)
    copied = []
    for local, name in ASSETS.items():
        if (directory / local).exists():
            shutil.copyfile(directory / local, target / name)
            copied.append(name)
    return copied


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("restore", "stage"))
    parser.add_argument("target", nargs="?")
    parser.add_argument("--site-only", action="store_true")
    args = parser.parse_args(argv)
    if args.command == "restore":
        got = restore(args.site_only)
        print("restored: " + (", ".join(k for k, ok in got.items() if ok) or "nothing (first run?)"))
    else:
        if not args.target:
            parser.error("stage needs a target folder")
        print("staged: " + ", ".join(stage(DATA_DIR, Path(args.target))))
    return 0


if __name__ == "__main__":
    sys.exit(main())
