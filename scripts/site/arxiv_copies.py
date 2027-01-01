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
default license are never downloaded. `push` uploads the copies to the public Hugging Face dataset
HF_ARXIV_REPO under arxiv/, with a README and the list (index.json); the server then fetches them
through the Hugging Face mirror (server_library_sync.py) into /files/arxiv/. Commit the two JSON
files after `push`, so the site and the server know of them.

The copies have a dataset of their own (2027-01-01): they are the only library files whose license
lets anybody have them, and the mirror the server uses reads public datasets only. The sell-side
reports and the other library files are in a private dataset (library_hf.py).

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
# git-ignored; the files keep their path in the dataset (arxiv/<id>.pdf)
STORE = Path(os.environ.get("ARXIV_COPIES_DIR") or ROOT / ".arxiv-copies")
ARXIV_REPO = os.environ.get("HF_ARXIV_REPO", "Barca21412/FinPaperRadar-arxiv-copies")
SITE = "https://quant.hfthnu.com"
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
                "(scripts/site/arxiv_copies.py). The PDFs are in the Hugging Face dataset HF_ARXIV_REPO under arxiv/.",
        "files": [copies[i] for i in sorted(copies)],
    })


LICENSE_NAMES = {
    "licenses/by": "CC BY", "licenses/by-sa": "CC BY-SA", "licenses/by-nc": "CC BY-NC", "licenses/by-nd": "CC BY-ND",
    "licenses/by-nc-sa": "CC BY-NC-SA", "licenses/by-nc-nd": "CC BY-NC-ND", "publicdomain/zero": "CC0",
}


def license_name(url: str) -> str:
    """"CC BY 4.0" for http://creativecommons.org/licenses/by/4.0/."""
    m = re.match(r"^https?://creativecommons\.org/((?:licenses|publicdomain)/[a-z-]+)/(\d\.\d)/?$", (url or "").strip())
    return f"{LICENSE_NAMES.get(m.group(1), m.group(1))} {m.group(2)}" if m else url


def dataset_card(files: list) -> str:
    """README.md of the public dataset: what the copies are, under which licenses, whom to ask for the rest."""
    counts: dict = {}
    for f in files:
        counts[f["license"]] = counts.get(f["license"], 0) + 1
    rows = "\n".join(f"| [{license_name(url)}]({url}) | {n} |" for url, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])))
    total = sum(f["size"] for f in files)
    return f"""---
license: other
license_name: per-paper-creative-commons
license_link: LICENSE.md
pretty_name: FinPaperRadar arXiv copies
language:
  - en
tags:
  - arxiv
  - finance
size_categories:
  - n<1K
---

# FinPaperRadar arXiv copies

PDF copies of arXiv papers shown on the [FinPaperRadar pages]({SITE}/arxiv/) of the AI + Finance
Open Platform. Only papers whose authors released them on arXiv under a Creative Commons license
or CC0 are here; the site's reader opens these copies, so a paper can be read without leaving the
page. Papers under arXiv's default license are not copied.

The records of the papers (titles, authors, abstracts, research tags) are in the dataset
[Barca21412/FinPaperRadar](https://huggingface.co/datasets/Barca21412/FinPaperRadar).

这里是"AI+金融开放平台"论文雷达里一部分 arXiv 论文的 PDF 副本：只收作者在 arXiv 上以知识共享许可（CC）或 CC0
发布的论文，供网站的站内阅读器使用。按 arXiv 默认许可发布的论文不转存。论文的题录、摘要和标签见数据集
[Barca21412/FinPaperRadar](https://huggingface.co/datasets/Barca21412/FinPaperRadar)。

| | |
|---|---|
| Papers | {len(files)} |
| Size | {total / 1e9:.2f} GB |

## Files

- `arxiv/<id>.pdf`: one file per paper, the version named in `index.json`, as arXiv serves it.
- `index.json`: for each paper its arXiv id, version, license, path, size in bytes and SHA-256.

## Licenses

Each paper is the work of its authors, who keep the copyright. Its license is the one the authors
chose on arXiv, recorded per paper in `index.json` and summarised in `LICENSE.md`:

| License | Papers |
|---|---|
{rows}

To cite a paper, cite the paper itself: `https://arxiv.org/abs/<id>`. If you are an author and
would like a copy removed, [tell us]({SITE}/about).

Thank you to arXiv for use of its open access interoperability.

## Other data

Other data on the platform (journal paper readings, the sell-side research index and replication
code, conference papers and more) are not part of this dataset. If you are interested, please get
in touch: {SITE}/about

平台上的其他数据（顶刊论文精读、卖方投研报告索引与复现代码、会议论文等）不在这个数据集里。
如果你对这些数据感兴趣，欢迎联系我们：{SITE}/about
"""


def license_note(files: list) -> str:
    """LICENSE.md: there is no one license; each paper has its own."""
    names = sorted({license_name(f["license"]) for f in files})
    return ("# Licenses\n\nThis dataset has no single license. Every PDF under `arxiv/` is distributed under the "
            "Creative Commons license (or CC0) its authors chose on arXiv; `index.json` gives the license of each paper "
            "by arXiv id. The licenses that occur: " + ", ".join(names) + ".\n\n"
            "The copyright of each paper stays with its authors. `README.md` and `index.json` themselves are CC0.\n")


def cmd_push(args) -> int:
    from huggingface_hub import HfApi
    data = read_json(COPIES, {"files": []})
    files = data["files"]
    bad = [f["path"] for f in files if not (STORE / f["path"]).is_file() or sha256(STORE / f["path"]) != f["sha256"]]
    if bad:
        raise SystemExit(f"{len(bad)} copies missing or changed in {STORE}, e.g. {bad[0]}: run download first")
    not_cc = [f["id"] for f in files if not copy_allowed(f["license"])]
    if not_cc:
        raise SystemExit(f"{len(not_cc)} listed copies are not under a Creative Commons license, e.g. {not_cc[0]}")
    api = HfApi(token=os.environ.get("HF_TOKEN") or None)
    api.create_repo(ARXIV_REPO, repo_type="dataset", private=False, exist_ok=True)
    # upload_large_folder (resumable) is not in every version of huggingface_hub; upload_folder is.
    if hasattr(api, "upload_large_folder"):
        api.upload_large_folder(repo_id=ARXIV_REPO, repo_type="dataset", folder_path=str(STORE), allow_patterns=["arxiv/*.pdf"])
    else:
        api.upload_folder(repo_id=ARXIV_REPO, repo_type="dataset", folder_path=str(STORE), allow_patterns=["arxiv/*.pdf"],
                          commit_message="arXiv copies")
    index = json.dumps({"files": files}, ensure_ascii=False, indent=1, sort_keys=True) + "\n"
    for name, text in (("README.md", dataset_card(files)), ("LICENSE.md", license_note(files)), ("index.json", index)):
        api.upload_file(path_or_fileobj=text.encode("utf-8"), path_in_repo=name, repo_id=ARXIV_REPO, repo_type="dataset",
                        commit_message=f"Update {name}")
    print(f"{len(files)} copies in https://huggingface.co/datasets/{ARXIV_REPO} under arxiv/")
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
