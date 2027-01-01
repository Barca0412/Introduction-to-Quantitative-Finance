#!/usr/bin/env python3
"""Fill the site's /files/ folder on the server from sources inside China, instead of GitHub.

Runs on the web server (it reads nothing from this machine and needs no deploy key):

    python3 ~/iqf-library-sync/repo/scripts/site/server_library_sync.py   # once by hand, then daily from cron

Setting it up on the server, step by step: scripts/site/server_library_sync.md (in Chinese).

The library files (report and paper PDFs, reproduction code) come from three places:
  - files committed to the repository: a shallow, sparse clone of the AtomGit mirror
    (GIT_MIRROR), which GitHub Actions keeps in step with main (sync-atomgit.yml);
  - copies of arXiv papers under a Creative Commons license (data/library/arxiv_copies.json,
    scripts/site/arxiv_copies.py): the public Hugging Face dataset HF_ARXIV_REPO through the
    mirror HF_ENDPOINT (default https://hf-mirror.com), no token; served at /files/arxiv/;
  - files kept outside Git (data/library/external.json: sell-side reports, their code, papers):
    WORKDIR/hf/, where the maintainer puts them (rsync) when they are added or changed. Their
    Hugging Face dataset is private (2027-01-01) and the mirror reads public datasets only, so
    this script does not download them, unless HF_LIBRARY_REPO is set (with a read-only token
    and an HF_ENDPOINT that serves private datasets).
Each file kept outside Git is checked against its SHA-256 in its list. A listed private file that
WORKDIR/hf/ does not hold yet (or holds an older copy of) is waited for: it is reported, whatever
/files/ has under that name is left as it is, and the rest of the run goes on.
Which files the site serves follows scripts/site/library_files.mjs (HOSTED_ROOTS, CODE_ROOT).
Only new or changed files are copied (to a temporary name, then renamed); files no longer listed
are removed from /files/ only, except in files/journals/, which server_journal_sync.py fills.
Nothing outside WEBROOT/files/ is written, except WORKDIR.

Settings (environment variables):
  WEBROOT          the site directory, default /var/www/quant (files go to WEBROOT/files/)
  WORKDIR          where the clone and the downloads are kept, default ~/iqf-library-sync
  GIT_MIRROR       default https://atomgit.com/Barca12345/Introduction-to-Quantitative-Finance.git
  HF_ENDPOINT      default https://hf-mirror.com (set to https://huggingface.co to skip the mirror)
  HF_ARXIV_REPO    the public dataset of arXiv copies, default Barca21412/FinPaperRadar-arxiv-copies
  HF_LIBRARY_REPO  not set by default: the private dataset, only where it can be downloaded
  HF_TOKEN         only with HF_LIBRARY_REPO: a read-only token (or ~/.cache/huggingface/token)
Options: --dry-run (say what would change), --skip-git, --skip-hf (use what WORKDIR already has).
Needs: git, Python 3.8+, `pip install --user huggingface_hub`.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

WEBROOT = Path(os.environ.get("WEBROOT", "/var/www/quant"))
WORKDIR = Path(os.environ.get("WORKDIR", Path.home() / "iqf-library-sync")).expanduser()
GIT_MIRROR = os.environ.get("GIT_MIRROR", "https://atomgit.com/Barca12345/Introduction-to-Quantitative-Finance.git")
HF_ENDPOINT = os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
HF_ARXIV_REPO = os.environ.get("HF_ARXIV_REPO", "Barca21412/FinPaperRadar-arxiv-copies")
HF_LIBRARY_REPO = os.environ.get("HF_LIBRARY_REPO", "").strip()

# Keep in step with scripts/site/library_files.mjs and library_index.mjs.
HOSTED_ROOTS = ("资料/卖方金工研报/", "论文/")
CODE_ROOT = "资料/研报复现代码/"
# Checked out: the library folders, the list of external files, and this script itself.
SPARSE = ["资料", "论文", "data/library", "scripts/site"]


def hosted(path: str) -> bool:
    parts = path.split("/")
    if any(p in ("", ".", "..") for p in parts) or parts[-1] == ".DS_Store":
        return False
    if path.startswith(CODE_ROOT):
        return True
    return path.lower().endswith(".pdf") and path.startswith(HOSTED_ROOTS)


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def run(*cmd: str, cwd: Path = None) -> None:
    print("$", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True)


def update_clone(repo: Path) -> None:
    """A shallow clone with only the library folders checked out (sparse)."""
    if not (repo / ".git").exists():
        repo.parent.mkdir(parents=True, exist_ok=True)
        run("git", "-c", "core.quotepath=off", "clone", "--depth", "1", "--filter=blob:none", "--sparse", GIT_MIRROR, str(repo))
        run("git", "sparse-checkout", "set", *SPARSE, cwd=repo)
    else:
        run("git", "fetch", "--depth", "1", "origin", "main", cwd=repo)
        run("git", "reset", "--hard", "origin/main", cwd=repo)


def repo_files(repo: Path) -> dict:
    """Committed library files: repository path -> file in the clone."""
    out = subprocess.run(["git", "-c", "core.quotepath=off", "ls-files", "-z", "--", *SPARSE[:2]],
                         cwd=repo, check=True, capture_output=True).stdout.decode("utf-8")
    return {p: repo / p for p in out.split("\0") if p and hosted(p) and (repo / p).is_file()}


def external_list(repo: Path) -> list:
    data = json.loads((repo / "data" / "library" / "external.json").read_text(encoding="utf-8"))
    return data["files"] if isinstance(data, dict) else data


ARXIV_ROOT = "arxiv/"


def arxiv_copies(repo: Path) -> list:
    """Copies of arXiv papers (arxiv_copies.py): same format as external.json, all under arxiv/."""
    path = repo / "data" / "library" / "arxiv_copies.json"
    if not path.exists():
        return []
    files = json.loads(path.read_text(encoding="utf-8"))["files"]
    bad = [f["path"] for f in files if not f["path"].startswith(ARXIV_ROOT) or "/" in f["path"][len(ARXIV_ROOT):]
           or not f["path"].endswith(".pdf") or ".." in f["path"]]
    if bad:
        raise SystemExit(f"{len(bad)} arXiv copies outside {ARXIV_ROOT}, e.g. {bad[0]}")
    return files


def wrong(files: list, store: Path) -> list:
    """The listed files that store does not hold as listed (missing, another size, another SHA-256)."""
    return [e for e in files if not (store / e["path"]).is_file()
            or (store / e["path"]).stat().st_size != e["size"] or sha256(store / e["path"]) != e["sha256"]]


def fetch(repo: str, files: list, store: Path, token) -> None:
    from huggingface_hub import snapshot_download
    print(f"downloading {len(files)} files from {HF_ENDPOINT} ({repo})", flush=True)
    escape = lambda p: "".join(f"[{c}]" if c in "*?[]" else c for c in p)
    snapshot_download(repo, repo_type="dataset", local_dir=str(store), max_workers=8, token=token,
                      allow_patterns=[escape(e["path"]) for e in files])


def update_external(library: list, arxiv: list, store: Path, download: bool, fetch=fetch) -> tuple:
    """Files kept outside Git: (path -> file in store, or None for one that is waited for; the waited-for paths).

    The arXiv copies are public: downloaded where missing or different, and the run stops if one
    still is. The library files are private: downloaded only where HF_LIBRARY_REPO is set; one
    that store does not hold as listed is waited for.
    """
    missing = wrong(arxiv, store)
    if missing and download:
        fetch(HF_ARXIV_REPO, missing, store, False)   # public: no token goes through the mirror
        missing = wrong(arxiv, store)
    if missing:
        raise SystemExit(f"{len(missing)} arXiv copies missing or different after download, e.g. {missing[0]['path']}")
    waiting = wrong(library, store)
    if waiting and download and HF_LIBRARY_REPO:
        fetch(HF_LIBRARY_REPO, waiting, store, os.environ.get("HF_TOKEN") or None)
        waiting = wrong(library, store)
    out = {e["path"]: store / e["path"] for e in library + arxiv}
    for e in waiting:
        out[e["path"]] = None
    return out, [e["path"] for e in waiting]


def same(a: Path, b: Path) -> bool:
    return b.is_file() and a.stat().st_size == b.stat().st_size and sha256(a) == sha256(b)


# Folders under files/ that another script fills (server_journal_sync.py: the attachments
# journals publish with their papers). This script neither lists nor removes what is in them.
KEPT_DIRS = ("journals",)


def kept(rel: str) -> bool:
    return rel.split("/", 1)[0] in KEPT_DIRS


def sync(wanted: dict, target: Path, dry_run: bool) -> dict:
    """Copy new and changed files into target; remove files there that are no longer listed."""
    counts = {"copied": 0, "unchanged": 0, "removed": 0}
    for rel, src in sorted(wanted.items()):
        if src is None:   # listed, not here yet: whatever the site has under this name stays
            continue
        dst = target / rel
        if same(src, dst):
            counts["unchanged"] += 1
            continue
        counts["copied"] += 1
        if dry_run:
            print("would copy", rel)
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_name(f".{dst.name}.part")
        shutil.copyfile(src, tmp)
        os.chmod(tmp, 0o644)
        os.replace(tmp, dst)
    if target.is_dir():
        for path in sorted(target.rglob("*"), reverse=True):
            rel = path.relative_to(target).as_posix()
            if kept(rel):
                continue
            if path.is_dir():
                # rsync's leftovers from the old upload from GitHub, and folders left empty
                if path.name == ".~tmp~" or (not dry_run and not any(path.iterdir())):
                    if dry_run:
                        print("would remove", rel + "/")
                    else:
                        shutil.rmtree(path, ignore_errors=True)
                continue
            if rel not in wanted and ".~tmp~" not in path.parts:
                counts["removed"] += 1
                if dry_run:
                    print("would remove", rel)
                else:
                    path.unlink()
    return counts


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--skip-git", action="store_true")
    parser.add_argument("--skip-hf", action="store_true")
    args = parser.parse_args(argv)
    if not WEBROOT.is_dir():
        raise SystemExit(f"WEBROOT {WEBROOT} does not exist")
    repo, store = WORKDIR / "repo", WORKDIR / "hf"
    if not args.skip_git:
        update_clone(repo)
    wanted = repo_files(repo)
    external, waiting = update_external(external_list(repo), arxiv_copies(repo), store, download=not args.skip_hf)
    overlap = set(wanted) & set(external)
    if overlap:
        raise SystemExit(f"{len(overlap)} files are both committed and external, e.g. {sorted(overlap)[0]}")
    wanted.update(external)
    counts = sync(wanted, WEBROOT / "files", args.dry_run)
    if waiting:
        print(f"{len(waiting)} library files are listed but not in {store} as listed (they are put there by hand, "
              f"see server_library_sync.md); the site keeps what it has. e.g. {waiting[0]}")
    print(f"{len(wanted)} library files: {counts['copied']} copied, {counts['unchanged']} unchanged, "
          f"{counts['removed']} removed{' (dry run)' if args.dry_run else ''} -> {WEBROOT / 'files'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
