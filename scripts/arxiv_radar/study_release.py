"""Keep the full-text readings of radar papers (study.py) in the GitHub Release `arxiv-study-data`.

    python -m scripts.arxiv_radar.study_release restore     # before the site build
    python -m scripts.arxiv_radar.study_release stage DIR   # gzip the files under their release names, for upload

With HF_DATA_REPO set the files are kept in the private dataset (scripts/data_packages.py): upload with
`python -m scripts.data_packages push arxiv-study-data <DIR>`, and restore reads them there with
HF_TOKEN. Without it: `gh release upload arxiv-study-data <DIR>/* --clobber` and the public release URL.
A missing file is not an error: the paper pages then show the abstract's points as before. Standard
library only: the site build installs no extras.

A file that is a symbolic link (a local working copy pointing at the readings being written) is never
overwritten by restore.
"""

from __future__ import annotations

import argparse
import gzip
import os
import sys
from pathlib import Path

from .. import data_packages

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data" / "arxiv_study"
TAG = os.environ.get("ARXIV_STUDY_RELEASE_TAG", "arxiv-study-data")
REPOSITORY = os.environ.get("GITHUB_REPOSITORY", "Barca0412/Introduction-to-Quantitative-Finance")
# local file -> release asset name (gzipped: the readings are about 45 MB of JSON)
# study_cs.json: conference papers the site lists without radar notes (cs_conference_papers), keyed cs_<studyKey>.
ASSETS = {"study.json": "arxiv-study.json.gz", "study_doi.json": "arxiv-study-doi.json.gz", "study_cs.json": "arxiv-study-cs.json.gz"}


def fetch(url: str):
    """The body, or None if no place has the file. scripts/data_packages.py says where it is read from."""
    return data_packages.fetch(url, agent="iqf-arxiv-study", timeout=120)


def restore(directory: Path = DATA_DIR, get=fetch) -> dict:
    """local name -> 'restored' | 'missing' | 'kept (link)'."""
    directory.mkdir(parents=True, exist_ok=True)
    got = {}
    for local, name in ASSETS.items():
        path = directory / local
        if path.is_symlink():
            got[local] = "kept (link)"
            continue
        body = get(f"https://github.com/{REPOSITORY}/releases/download/{TAG}/{name}")
        if body is None:
            got[local] = "missing"
            continue
        path.write_bytes(gzip.decompress(body))
        got[local] = "restored"
    return got


def stage(directory: Path, target: Path) -> list:
    target.mkdir(parents=True, exist_ok=True)
    staged = []
    for local, name in ASSETS.items():
        path = directory / local
        if path.exists():
            (target / name).write_bytes(gzip.compress(path.read_bytes(), mtime=0))
            staged.append(name)
    return staged


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("restore", "stage"))
    parser.add_argument("target", nargs="?")
    args = parser.parse_args(argv)
    if args.command == "restore":
        got = restore()
        print("; ".join(f"{k}: {v}" for k, v in got.items()))
    else:
        if not args.target:
            parser.error("stage needs a target folder")
        print("staged: " + (", ".join(stage(DATA_DIR, Path(args.target))) or "nothing"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
