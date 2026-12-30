"""The data, code and appendix files journals publish with their papers, matched to the papers of items.json.

    python -m scripts.journals.attachments [--index FILE]

The web server keeps the files (scripts/site/server_journal_sync.py) and lists them in
https://quant.hfthnu.com/files/journals/index.json. This reads that list, finds the paper each file
belongs to and writes data/journals/files.json: paper id -> its files. site_data.py puts them on the
paper's page. When the list cannot be read, the last files.json stays as it is.

A paper is found by its page at the journal; one of 会计研究 (which has no page of its own to link) or
经济研究 by year, issue and title (会计研究 prints only the beginning of a long title, but
names the attached file after the whole one). A file whose paper is not found is left out and counted.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import collect

INDEX_URL = "https://quant.hfthnu.com/files/journals/index.json"
FILES_FILE = collect.DATA_DIR / "files.json"
BY_TITLE = ("erj", "kjyj")
# Files the journal's own site shows on the wrong paper's page: file path -> url of the paper it belongs to.
# 金融研究 2025 no. 8: the appendix of 《我国量化私募基金的业绩和系统性尾部风险》 is on the page of the paper before it.
MISFILED = {"jryj/2025-08/1517-appendix.pdf": "http://www.jryj.org.cn/CN/abstract/abstract1518.shtml"}
# What the journals call a file -> what the page calls it (resources.jpFile_*).
KINDS = ("replication", "attachment", "supplement", "appendix", "digest")


def letters(title: str) -> str:
    return re.sub(r"[\W_]", "", title or "").lower()


def _by_title(paper: Dict[str, Any], labels: List[str], items: List[Dict[str, Any]]) -> Optional[str]:
    """The one paper of the same issue with this title; None when there is none, or more than one."""
    name = letters(paper.get("title", ""))
    if len(name) < 6:
        return None
    same = [it["id"] for it in items if letters(it["title"]) == name]
    if not same and paper.get("cut"):
        same = [it["id"] for it in items if letters(it["title"]).startswith(name)]
    if not same:  # the file is named after the paper
        same = [it["id"] for it in items if len(letters(it["title"])) > 8 and any(letters(it["title"]) in letters(label) for label in labels)]
    return same[0] if len(same) == 1 else None


def _shown(e: Dict[str, Any]) -> Dict[str, Any]:
    return {"kind": e["kind"] if e["kind"] in KINDS else "attachment", "ext": e["path"].rsplit(".", 1)[-1], "size": e["size"],
            "path": e["path"], **({"broken": True} if e.get("bad_zip") else {}),
            **{k: e[k] for k in ("entries", "has") if e.get(k)}}


def match(index: Dict[str, Any], items: List[Dict[str, Any]]) -> Dict[str, Any]:
    """{ files: paper id -> [file], alone: [papers of the list not found among items] }"""
    by_url = {it["url"]: it["id"] for it in items if it.get("url") and not it.get("link")}  # "link": not the paper's own page
    by_issue: Dict[tuple, List[Dict[str, Any]]] = {}
    for it in items:
        if it["src"] in BY_TITLE and it.get("cite"):
            by_issue.setdefault((it["src"], it["cite"]["year"], it["cite"]["issue"]), []).append(it)
    listed: Dict[str, List[Dict[str, Any]]] = {}
    moved: List[tuple] = []
    for entry in index.get("files", {}).values():
        if entry["path"] in MISFILED:
            moved.append((by_url.get(MISFILED[entry["path"]]), entry))
        else:
            listed.setdefault(entry["paper"], []).append(entry)
    out: Dict[str, List[Dict[str, Any]]] = {}
    alone = []
    for key, entries in listed.items():
        paper = index.get("papers", {}).get(key) or {}
        found = by_url.get(paper.get("url", ""))
        if not found and paper.get("journal") in BY_TITLE:
            found = _by_title(paper, [e.get("label", "") for e in entries], by_issue.get((paper["journal"], paper["year"], paper["issue"]), []))
        if not found:
            alone.append({k: paper.get(k) for k in ("journal", "year", "issue", "title")})
            continue
        out.setdefault(found, []).extend(map(_shown, entries))
    for found, entry in moved:
        if found:
            out.setdefault(found, []).append(_shown(entry))
    for files in out.values():
        files.sort(key=lambda f: (KINDS.index(f["kind"]), f["path"]))
    return {"files": out, "alone": alone}


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--index", help="a copy of index.json instead of the one on the server")
    args = parser.parse_args(argv)
    try:
        index = (json.loads(Path(args.index).read_text(encoding="utf-8")) if args.index
                 else collect._get(INDEX_URL, collect.API_UA).json())
        if not index.get("files"):
            raise ValueError("the list is empty")
    except Exception as exc:  # noqa: BLE001 - the pages keep the files of the last run
        print(f"附件清单没读到（{type(exc).__name__}），沿用上一次的 files.json")
        return 0
    items = collect.load_store()["items"]
    got = match(index, items)
    FILES_FILE.write_text(json.dumps(got["files"], ensure_ascii=False) + "\n", encoding="utf-8")
    names, by_id = {j["id"]: j["name"] for j in collect.load_sources()}, {it["id"]: it for it in items}
    print("| 期刊 | 有附件的论文 | 其中网站收录的 | 没对上的附件论文 |\n|---|---|---|---|")
    for src in sorted({by_id[i]["src"] for i in got["files"]} | {a["journal"] for a in got["alone"]}):
        mine = [i for i in got["files"] if by_id[i]["src"] == src]
        print(f"| {names.get(src, src)} | {len(mine)} | {sum(1 for i in mine if by_id[i].get('keep') is True)} | {sum(1 for a in got['alone'] if a['journal'] == src)} |")
    return 0


if __name__ == "__main__":
    sys.exit(main())
