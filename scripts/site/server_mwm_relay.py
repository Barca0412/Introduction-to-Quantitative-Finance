#!/usr/bin/env python3
"""Keep what 管理世界 publishes about its current issue: title, authors, abstract, issue and pages.

Runs on the web server, which is inside China: the journal's site (www.mwm.net.cn) does not answer
from abroad, and it shows only the current issue. When the next issue comes out, the article pages
of the one before are emptied. So this script is run every week and adds what it finds to one file:

    python3 server_mwm_relay.py OUT.json [--dry-run]

OUT.json holds every paper seen so far, newest first:
    {"journal": "管理世界", "updated": "...", "papers": [{"url", "title", "title_en", "authors",
     "orgs", "date", "year", "issue", "pages", "abstract", "keywords", "first_seen", "live"}]}
A paper already in the file is not asked for again. "live" says whether the current list still
links the paper's page: once it does not, the page is empty and nobody should be sent there. The
file is written only when the list page answered with papers, so a bad day at the journal's site
loses nothing.

Only the pages the journal's own "本期要目" list links are read (about a dozen a month), one at a
time, DELAY seconds apart. There is no full text on the site and none is fetched.
Standard library only.
"""

from __future__ import annotations

import html
import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

BASE = "http://www.mwm.net.cn"
LIST = BASE + "/web/bqym?leafid=226&curpage={page}&pagesize=10"
UA = "FinPaperRadar-journals/0.1 (+https://quant.hfthnu.com)"
DELAY = 2.0
MAX_PAGES = 6  # of the list: an issue has about a dozen papers, ten to a page


def get(url: str) -> str:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=40) as response:
        return response.read().decode("utf-8", "replace")


def plain(fragment: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", fragment))).strip()


def list_links(page: str) -> List[str]:
    """The article pages a list page links, in the page's order, once each."""
    seen: List[str] = []
    for doc in re.findall(r"/web/xq\?leafId=226&(?:amp;)?docId=(\d+)", page):
        url = f"{BASE}/web/xq?leafId=226&docId={doc}"
        if url not in seen:
            seen.append(url)
    return seen


def list_pages(page: str) -> int:
    m = re.search(r"pageCount\s*=\s*parseInt\((\d+)\)", page)
    return max(1, min(int(m.group(1)), MAX_PAGES)) if m else 1


def parse_article(page: str, url: str) -> Optional[Dict[str, Any]]:
    """One article page as a record, or None when the page is empty (an issue that was taken down)."""
    start, end = page.find("titletext"), page.find("content6_bg")
    if start < 0:
        return None
    body = page[page.rfind("<", 0, start):end if end > start else len(page)]
    paras = [p for p in (plain(x) for x in re.split(r"</p>", body)) if p]
    if not paras:
        return None
    title = paras[0]
    day = re.search(r"(20\d\d)年(\d{1,2})月(\d{1,2})日", " ".join(paras[:3]))
    if not title or not day:
        return None
    record: Dict[str, Any] = {"url": url, "title": title, "title_en": "", "authors": [], "orgs": [],
                              "date": f"{day.group(1)}-{int(day.group(2)):02d}-{int(day.group(3)):02d}",
                              "year": 0, "issue": 0, "pages": "", "abstract": "", "keywords": []}
    section = ""
    for p in paras[1:]:
        if p.startswith("摘要：") or p.startswith("摘要:"):
            record["abstract"], section = p[3:].strip(), ""
        elif p.startswith("关键词：") or p.startswith("关键词:"):
            record["keywords"], section = [k for k in re.split(r"[\s;；,，]+", p[4:]) if k], ""
        elif re.fullmatch(r"作者\s*[:：]", p):
            section = "authors"
        elif re.fullmatch(r"文章刊发\s*[:：]", p):
            section = "cite"
        elif section == "authors":
            m = re.fullmatch(r"([^（(]{1,40})[（(](.+)[）)]", p)
            record["authors"].append((m.group(1) if m else p).strip())
            record["orgs"].append(m.group(2).strip() if m else "")
        elif section == "cite":
            m = re.search(r"《管理世界》[，,]\s*(20\d\d)年第\s*(\d{1,2})\s*期[，,]\s*第\s*([\d~～—–\-、,，+ ]+?)\s*页", p)
            if m:
                record["year"], record["issue"], record["pages"] = int(m.group(1)), int(m.group(2)), re.sub(r"[、,，+ ]+", ", ", re.sub(r"[~～—–]", "-", m.group(3)))
            m = re.match(r"[A-Za-z ,.\-'’]+?\.\s+(.+?)\s*\[J\]", p)
            if m and not record["title_en"]:
                record["title_en"] = m.group(1).strip()
    return record if record["abstract"] or record["authors"] else None


def collect(known: Dict[str, Dict[str, Any]], http: Callable[[str], str] = get, wait: Callable[[float], None] = time.sleep) -> Tuple[List[Dict[str, Any]], List[str]]:
    """The papers the current list links that `known` does not have, and every page the list links.
    Raises when the list has no paper."""
    first = http(LIST.format(page=1))
    links = list_links(first)
    for n in range(2, list_pages(first) + 1):
        wait(DELAY)
        links += [u for u in list_links(http(LIST.format(page=n))) if u not in links]
    if not links:
        raise RuntimeError("the list page links no paper")
    now, new = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), []
    for url in links:
        if url in known:
            continue
        wait(DELAY)
        record = parse_article(http(url), url)
        if record:
            record["first_seen"] = now
            new.append(record)
    return new, links


def mark_live(papers: List[Dict[str, Any]], links: List[str]) -> int:
    """Set each paper's "live" to whether the current list links its page; how many changed."""
    changed = 0
    for p in papers:
        live = p["url"] in links
        if p.get("live") is not live:
            p["live"], changed = live, changed + 1
    return changed


def main(argv: List[str]) -> int:
    args = [a for a in argv if not a.startswith("--")]
    if len(args) != 1:
        print(__doc__.split("\n\n")[1], file=sys.stderr)
        return 2
    out, dry = Path(args[0]), "--dry-run" in argv
    stored = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {"papers": []}
    known = {p["url"]: p for p in stored["papers"]}
    new, links = collect(known)
    papers = sorted(list(known.values()) + new, key=lambda p: (p["date"], p["url"]), reverse=True)
    moved = mark_live(papers, links)
    print(f"{len(new)} new, {len(papers)} in all, {sum(1 for p in papers if not p['live'])} no longer on the site"
          + (" (dry run: nothing written)" if dry else ""))
    for p in new:
        print(f"  {p['date']} {p['year']}-{p['issue']:02d} {p['title'][:40]}")
    if (new or moved) and not dry:
        out.parent.mkdir(parents=True, exist_ok=True)
        tmp = out.with_suffix(".tmp")
        tmp.write_text(json.dumps({"journal": "管理世界", "updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                                   "papers": papers}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        tmp.replace(out)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
