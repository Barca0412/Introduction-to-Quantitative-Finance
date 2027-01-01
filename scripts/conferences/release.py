"""Keep the conference data between runs in the GitHub Release `conferences-data`.

    python -m scripts.conferences.release restore [--site-only]
    python -m scripts.conferences.release stage DIR    # copy the files under their release names, for upload

With HF_DATA_REPO set the files are kept in the private dataset instead (scripts/data_packages.py):
restore reads them there with HF_TOKEN, and the workflow uploads with
`python -m scripts.data_packages push conferences-data <DIR>`. Without it the workflow uploads with
`gh release upload conferences-data <files> --clobber` and restore reads the public release URL. A
missing file (the first run) is not an error. Standard library only: the site build installs no extras.
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
from pathlib import Path

from .. import data_packages

ROOT = Path(__file__).resolve().parents[2]


def fetch(url: str):
    """The body, or None if no place has the file. scripts/data_packages.py says where it is read from."""
    return data_packages.fetch(url, agent="iqf-conferences")

DATA_DIR = ROOT / "data" / "conferences"
TAG = os.environ.get("CONFERENCES_RELEASE_TAG", "conferences-data")
REPOSITORY = os.environ.get("GITHUB_REPOSITORY", "Barca0412/Introduction-to-Quantitative-Finance")
# local file -> release asset name
ASSETS = {"items.json": "conferences-items.json", "site.json": "conferences-site.json", "dashboard.json": "conferences-dashboard.json", "sessions.json": "conferences-sessions.json",
          "collect_log.jsonl": "conferences-collect-log.jsonl"}
SITE_ASSETS = ("site.json", "dashboard.json", "sessions.json")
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
