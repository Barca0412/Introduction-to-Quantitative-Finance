"""Keep the computer-science conference enrichment in the GitHub Release `cs-papers-data`.

    python -m scripts.cs_papers.release restore [--site-only]
    python -m scripts.cs_papers.release stage DIR    # copy the files under their release names, for upload

`site.json` is what the site build reads (scripts/site/cs_papers.mjs): each paper's Chinese title,
one-line summary, tags, institutions and awards. The other files let a later run resume:
abstracts fetched (sources.json), descriptions accepted (describe.json) and the award lists
collected (awards-raw/*.json, kept as one file). Upload with
`gh release upload cs-papers-data <files> --clobber`. Downloads use the public release URL, so the
site build needs no token; a missing asset is not an error, and the pages then show the papers
without the Chinese fields. Standard library only.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data" / "cs_papers"
TAG = os.environ.get("CS_PAPERS_RELEASE_TAG", "cs-papers-data")
REPOSITORY = os.environ.get("GITHUB_REPOSITORY", "Barca0412/Introduction-to-Quantitative-Finance")
# local file -> release asset name
ASSETS = {"site.json": "cs-papers-site.json", "sources.json": "cs-papers-sources.json",
          "describe.json": "cs-papers-describe.json", "awards.json": "cs-papers-awards.json",
          "awards-raw.json": "cs-papers-awards-raw.json"}
SITE_ASSETS = ("site.json",)


def fetch(url: str):
    """The body, or None for 404."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "iqf-cs-papers"}), timeout=60) as response:
            return response.read()
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise


def restore(site_only: bool = False, directory: Path = DATA_DIR, get=fetch) -> dict:
    directory.mkdir(parents=True, exist_ok=True)
    got = {}
    for local in (SITE_ASSETS if site_only else tuple(ASSETS)):
        body = get(f"https://github.com/{REPOSITORY}/releases/download/{TAG}/{ASSETS[local]}")
        if body is not None:
            if local == "awards-raw.json":
                raw = directory / "awards-raw"
                raw.mkdir(exist_ok=True)
                for name, content in json.loads(body).items():
                    (raw / name).write_text(json.dumps(content, ensure_ascii=False, indent=1), encoding="utf-8")
            else:
                (directory / local).write_bytes(body)
        got[local] = body is not None
    return got


def stage(directory: Path, target: Path) -> list:
    target.mkdir(parents=True, exist_ok=True)
    out = []
    raw = directory / "awards-raw"
    if raw.is_dir():
        bundle = {f.name: json.loads(f.read_text(encoding="utf-8")) for f in sorted(raw.glob("*.json"))}
        (directory / "awards-raw.json").write_text(json.dumps(bundle, ensure_ascii=False), encoding="utf-8")
    for local, asset in ASSETS.items():
        source = directory / local
        if source.exists():
            shutil.copyfile(source, target / asset)
            out.append(target / asset)
    return out


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("restore")
    r.add_argument("--site-only", action="store_true")
    s = sub.add_parser("stage")
    s.add_argument("dir", type=Path)
    args = parser.parse_args(argv)
    if args.cmd == "restore":
        got = restore(args.site_only)
        print("restored:", ", ".join(k for k, v in got.items() if v) or "nothing")
        return 0
    files = stage(DATA_DIR, args.dir)
    print("\n".join(str(f) for f in files))
    return 0


if __name__ == "__main__":
    sys.exit(main())
