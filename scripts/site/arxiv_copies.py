#!/usr/bin/env python3
"""Copies of the paper radar's arXiv papers whose own license allows it, for the site's reader.

Run by a maintainer, on a machine with fast access to arXiv (not the server, which reaches arXiv
at a few dozen KB/s):

    python3 scripts/site/arxiv_copies.py licenses   # each radar paper's license, from arXiv's OAI-PMH
    python3 scripts/site/arxiv_copies.py download   # the allowed ones' PDFs, into .arxiv-copies/
    python3 scripts/site/arxiv_copies.py push       # those PDFs to the Hugging Face dataset

`licenses` keeps data/library/arxiv_licenses.json: every radar paper's license and latest version,
asked once per paper. `download` fetches the PDF of that version for every paper under a Creative
Commons license or CC0 (scripts/site/arxiv_copies.mjs, copyAllowed) and writes
data/library/arxiv_copies.json: path, size and SHA-256 of each copy. Papers under arXiv's own
default license are never downloaded. `push` uploads the copies to HF_LIBRARY_REPO under arxiv/;
the server then fetches them through the Hugging Face mirror (server_library_sync.py) into
/files/arxiv/. Commit the two JSON files after `push`, so the site and the server know of them.

arXiv's terms for its interfaces: one request every 3 seconds, one connection at a time. Both
commands keep to that and can be stopped and rerun: what is done is kept.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LICENSES = ROOT / "data" / "library" / "arxiv_licenses.json"
COPIES = ROOT / "data" / "library" / "arxiv_copies.json"
STORE = ROOT / ".arxiv-copies"  # git-ignored; the files keep their path in the dataset (arxiv/<id>.pdf)
SITE_DATA = os.environ.get("RADAR_DATA", "https://quant.hfthnu.com/arxiv-data/")
UA = "FinPaperRadar-atlas/0.1 (+https://quant.hfthnu.com)"
PAUSE = 3.2
ID = re.compile(r"^\d{4}\.\d{4,5}$")
CC = re.compile(r"^https?://creativecommons\.org/(licenses/[a-z-]+|publicdomain/zero)/\d\.\d/?$")


def copy_allowed(license_url: str) -> bool:
    """Same rule as copyAllowed in arxiv_copies.mjs: any Creative Commons license, or CC0."""
    return bool(CC.match((license_url or "").strip()))


def get(url: str, timeout: int = 90) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def read_json(path: Path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def write_json(path: Path, data) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def radar_ids() -> list:
    """The arXiv papers the radar shows, from its public data (the live site by default)."""
    if SITE_DATA.startswith("http"):
        load = lambda name: json.loads(get(SITE_DATA + name))
    else:
        load = lambda name: json.loads((Path(SITE_DATA) / name).read_text(encoding="utf-8"))
    manifest = load("manifest.json")
    ids = set()
    for group in [manifest["recent"], *(manifest.get("archive") or [])]:
        for part in group["papers"]:
            for r in load(part["file"])["papers"]:
                if r.get("ar") == 1 and ID.match(str(r.get("id", ""))):
                    ids.add(r["id"])
    return sorted(ids)


def parse_record(xml: str) -> dict:
    """License and latest version from an OAI-PMH arXivRaw record."""
    lic = re.search(r"<license>(.*?)</license>", xml, re.S)
    versions = [int(v) for v in re.findall(r'<version version="v(\d+)">', xml)]
    return {"license": lic.group(1).strip() if lic else "", "version": max(versions) if versions else 1}


def cmd_licenses(args) -> int:
    known = read_json(LICENSES, {})
    ids = args.ids or radar_ids()
    todo = [i for i in ids if i not in known]
    print(f"{len(ids)} papers; {len(ids) - len(todo)} known; asking arXiv for {len(todo)}", flush=True)
    for n, i in enumerate(todo, 1):
        url = f"https://export.arxiv.org/oai2?verb=GetRecord&identifier=oai:arXiv.org:{i}&metadataPrefix=arXivRaw"
        try:
            known[i] = parse_record(get(url).decode("utf-8"))
        except Exception as e:  # noqa: BLE001 - asked again on the next run
            print(f"  {i}: {type(e).__name__}: {e}", flush=True)
        if n % 25 == 0 or n == len(todo):
            write_json(LICENSES, known)
            print(f"  {n}/{len(todo)}", flush=True)
        time.sleep(PAUSE)
    write_json(LICENSES, known)
    allowed = sum(1 for v in known.values() if copy_allowed(v.get("license", "")))
    print(f"{len(known)} licenses known; {allowed} may be copied")
    return 0


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def cmd_download(args) -> int:
    known = read_json(LICENSES, {})
    copies = {f["id"]: f for f in read_json(COPIES, {"files": []})["files"]}
    wanted = {i: v for i, v in known.items() if copy_allowed(v.get("license", ""))}
    # a paper whose license changed to one that does not allow copies: drop it
    for i in [i for i in copies if i not in wanted]:
        del copies[i]
    todo = [i for i in sorted(wanted) if i not in copies or copies[i]["version"] != wanted[i]["version"]
            or not (STORE / copies[i]["path"]).is_file()]
    if args.limit:
        todo = todo[: args.limit]
    print(f"{len(wanted)} papers may be copied; {len(copies)} copied; downloading {len(todo)}", flush=True)
    (STORE / "arxiv").mkdir(parents=True, exist_ok=True)
    for n, i in enumerate(todo, 1):
        v = wanted[i]["version"]
        path = f"arxiv/{i}.pdf"
        target = STORE / path
        try:
            body = get(f"https://arxiv.org/pdf/{i}v{v}", timeout=180)
            if not body.startswith(b"%PDF"):
                raise ValueError("not a PDF")
            tmp = target.with_suffix(".part")
            tmp.write_bytes(body)
            os.replace(tmp, target)
            copies[i] = {"id": i, "version": v, "license": wanted[i]["license"], "path": path,
                         "size": target.stat().st_size, "sha256": sha256(target)}
        except Exception as e:  # noqa: BLE001 - tried again on the next run
            print(f"  {i}: {type(e).__name__}: {e}", flush=True)
        if n % 25 == 0 or n == len(todo):
            save_copies(copies)
            print(f"  {n}/{len(todo)}", flush=True)
        time.sleep(PAUSE)
    save_copies(copies)
    total = sum(f["size"] for f in copies.values())
    print(f"{len(copies)} copies, {total / 1e9:.2f} GB, listed in {COPIES.relative_to(ROOT)}")
    return 0


def save_copies(copies: dict) -> None:
    write_json(COPIES, {
        "note": "arXiv papers the site keeps a copy of, under their own Creative Commons license "
                "(scripts/site/arxiv_copies.py). The PDFs are in the Hugging Face dataset under arxiv/.",
        "files": [copies[i] for i in sorted(copies)],
    })


def cmd_push(args) -> int:
    from huggingface_hub import HfApi
    repo = os.environ.get("HF_LIBRARY_REPO", "Barca21412/iqf-library")
    files = read_json(COPIES, {"files": []})["files"]
    bad = [f["path"] for f in files if not (STORE / f["path"]).is_file() or sha256(STORE / f["path"]) != f["sha256"]]
    if bad:
        raise SystemExit(f"{len(bad)} copies missing or changed in {STORE}, e.g. {bad[0]}: run download first")
    api = HfApi(token=os.environ.get("HF_TOKEN") or None)
    api.create_repo(repo, repo_type="dataset", private=True, exist_ok=True)
    api.upload_large_folder(repo_id=repo, repo_type="dataset", folder_path=str(STORE), allow_patterns=["arxiv/*.pdf"])
    print(f"{len(files)} copies in https://huggingface.co/datasets/{repo} under arxiv/")
    return 0


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    lic = sub.add_parser("licenses")
    lic.add_argument("ids", nargs="*", help="only these papers (default: every radar paper)")
    dl = sub.add_parser("download")
    dl.add_argument("--limit", type=int, default=0, help="at most this many downloads this run")
    sub.add_parser("push")
    args = p.parse_args(argv)
    return {"licenses": cmd_licenses, "download": cmd_download, "push": cmd_push}[args.cmd](args)


if __name__ == "__main__":
    sys.exit(main())
