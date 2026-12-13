"""Collect the papers of finance conferences from their public programs.

    python -m scripts.conferences.collect [--only afa] [--years 2024,2025]

Reads scripts/conferences/sources.yaml and adds papers to data/conferences/items.json (one line per
conference and year to data/conferences/collect_log.jsonl).
  - AFA: the AFA's sessions in the AEA/ASSA program (one page up to 2020, paged after), then each
    session page: paper titles, authors with their institutions, abstract, paper link.
  - EFA: the ConfTool program, day by day, then each session.
A finished meeting is read once: a year whose papers are stored is skipped unless --refresh is given.
The current and coming meetings are read again each run (programs change until the meeting).
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import urljoin

import yaml

from scripts.journals.collect import BROWSER_UA, _get, plain

ROOT = Path(__file__).resolve().parents[2]
SOURCES_FILE = Path(__file__).with_name("sources.yaml")
DATA_DIR = ROOT / "data" / "conferences"
ITEMS_FILE = DATA_DIR / "items.json"
LOG_FILE = DATA_DIR / "collect_log.jsonl"
AEA = "https://www.aeaweb.org"
DELAY = 1.0
MONTHS = {m: i + 1 for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split())}


def load_sources(path: Path = SOURCES_FILE) -> List[Dict[str, Any]]:
    out = (yaml.safe_load(path.read_text(encoding="utf-8")) or {}).get("conferences") or []
    for c in out:
        for key in ("id", "name", "name_en", "kind", "home"):
            if not c.get(key):
                raise SystemExit(f"sources.yaml {c.get('id')}: missing {key}")
        if c["kind"] not in FETCHERS:
            raise SystemExit(f"sources.yaml {c['id']}: unknown kind")
    return out


def load_store(path: Path = ITEMS_FILE) -> Dict[str, Any]:
    if not path.exists():
        return {"items": []}
    return {"items": json.loads(path.read_text(encoding="utf-8")).get("items") or []}


def save_store(store: Dict[str, Any], path: Path = ITEMS_FILE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    store["items"].sort(key=lambda it: (it["date"], it["id"]), reverse=True)
    path.write_text(json.dumps(store, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def _page(http: Callable, url: str) -> str:
    import time
    time.sleep(DELAY)
    r = http(url, BROWSER_UA)
    r.encoding = r.apparent_encoding or "utf-8"
    return r.text


def _text(fragment: str) -> str:
    return plain(re.sub(r"<br\s*/?>", " ", fragment or ""), 4000)


Q = "['\"]"  # older AEA pages use double quotes in class names, newer ones single quotes


# --------------------------------------------------------------------------
# AEA / ASSA program (AFA)
# --------------------------------------------------------------------------

def aea_sessions(text: str, host: str) -> List[str]:
    """Session ids on a program list page whose host is the association."""
    out = []
    for part in re.split(rf"(?=<article class={Q}session-item{Q})", text)[1:]:
        sid = re.search(r'id="(\d+)"', part[:200])
        hosted = re.search(rf"class={Q}association-name{Q}>\s*([^<]+?)\s*<", part)
        if sid and hosted and hosted.group(1) == host:
            out.append(sid.group(1))
    return out


def aea_day(text: str) -> Optional[str]:
    """'Friday, Jan. 5, 2018' on a session page -> 2018-01-05."""
    m = re.search(r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? (\d{1,2}), (20\d\d)", text)
    return f"{int(m.group(3)):04d}-{MONTHS[m.group(1).lower()]:02d}-{int(m.group(2)):02d}" if m else None


def aea_session(text: str, url: str, src: str, year: int) -> List[Dict[str, Any]]:
    """Papers of one session page: title, authors and institutions, abstract, paper link, session."""
    heads = [_text(h) for h in re.findall(r"<h1[^>]*>(.*?)</h1>", text, re.S)]
    # The first <h1> is the site logo; the session's own title is the last one.
    session = next((h for h in reversed(heads) if h and "American Economic Association" not in h), "")
    day = aea_day(text) or f"{year}-01-03"
    sid = (re.search(r"/(\d+)(?:\?|$)", url) or [None, ""])[1]
    out = []
    for block in re.split(rf"<article class={Q}paper{Q}", text)[1:]:
        title = _text((re.search(rf"class={Q}paper-title{Q}>(.*?)</h3>", block, re.S) or [None, ""])[1])
        if not title:
            continue
        authors = [{"name": _text(n), "org": _text(o)} for n, o in
                   re.findall(rf"<div class={Q}name{Q}>(.*?)</div>\s*,?\s*(?:<div class={Q}organization{Q}>(.*?)</div>)?", block, re.S)]
        abstract = re.search(rf"<section class={Q}abstract{Q}>(.*?)</section>", block, re.S)
        abstract = re.sub(r"^\s*Abstract\s+", "", _text(re.sub(r"<h4[^>]*>.*?</h4>", " ", abstract.group(1), flags=re.S))) if abstract else ""
        paper = re.search(r'href="(/conference/\d+/(?:preliminary|program)/paper/[^"]+)"', block)
        pid = (re.match(r'\s*id="(\d+)"', block) or [None, ""])[1]
        out.append({"id": f"{src}:{year}:{pid or title[:60]}", "src": src, "year": year, "date": day,
                    "session": session, "session_id": sid, "title": title,
                    "authors": [a for a in authors if a["name"]][:30],
                    "url": urljoin(AEA, paper.group(1)) if paper else url, "abstract": plain(abstract)})
    return out


def aea_session_ids_browser(year: int, host: str) -> List[str]:
    """From 2021 the program lists sessions page by page through its own script, which plain requests
    cannot reach. A headless browser opens the program, picks the host association and "all on one
    page" in the program's own search form, runs its search and reads the session ids."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        try:
            page = browser.new_page(user_agent=BROWSER_UA)
            page.goto(f"{AEA}/conference/{year}/preliminary", timeout=90_000, wait_until="domcontentloaded")
            page.wait_for_function("typeof submitPrelimSearch === 'function'", timeout=60_000)
            ids = page.evaluate("""async (host) => {
                const assoc = document.querySelector("select[name='search[assoc]']")
                const option = [...assoc.options].find((o) => o.textContent.trim().startsWith(host))
                if (!option) return []
                assoc.value = option.value
                const rpp = document.querySelector("[name='search[view][rpp]']")
                if (rpp) rpp.value = [...rpp.options].map((o) => o.value).sort((a, b) => b - a)[0]
                submitPrelimSearch()
                const hosted = () => [...document.querySelectorAll('#searchResults article.session-item')]
                  .filter((a) => a.textContent.includes(host))
                let last = -1
                for (let i = 0; i < 60; i++) {
                  await new Promise((r) => setTimeout(r, 1000))
                  const n = hosted().length
                  if (n > 0 && n === last) break
                  last = n
                }
                return hosted().map((a) => a.id)
            }""", host)
        finally:
            browser.close()
    return [i for i in ids if i.isdigit()]


def fetch_aea(conf: Dict[str, Any], year: int, http: Callable = _get) -> List[Dict[str, Any]]:
    base = f"{AEA}/conference/{year}/preliminary"
    # Up to 2020 every session is on the first page; later years need the program's own search.
    first = _page(http, base)
    sessions = aea_sessions(first, conf["host"])
    if "page=2" in first.replace("&amp;", "&"):
        sessions = aea_session_ids_browser(year, conf["host"])
    sessions = list(dict.fromkeys(sessions))
    if not sessions:
        raise RuntimeError(f"no {conf['host']} sessions in the {year} program")
    out = []
    for sid in sessions:
        url = f"{base}/{sid}"
        out += aea_session(_page(http, url), url, conf["id"], year)
    return out


# --------------------------------------------------------------------------
# ConfTool (EFA)
# --------------------------------------------------------------------------

def conftool_session(text: str, url: str, src: str, year: int, day: str) -> List[Dict[str, Any]]:
    session = _text((re.search(r"<span class=['\"]font14['\"]><b>(.*?)</b>", text, re.S) or [None, ""])[1])
    out = []
    for block in re.split(r"<div id='paperID", text)[1:]:
        title = _text((re.search(r'<p class="paper_title">(.*?)</p>', block, re.S) or [None, ""])[1])
        if not title:
            continue
        raw = (re.search(r'<p class="paper_author">(.*?)</p>', block, re.S) or [None, ""])[1]
        orgs = dict(re.findall(r"(\d+):\s*(?:&nbsp;)?\s*([^;<]+)", html.unescape(
            (re.search(r'<p class="paper_organisation">(.*?)</p>', block, re.S) or [None, ""])[1])))
        authors = []
        for name, sup in re.findall(r"([^,<>]+?)\s*(?:</u>)?\s*<sup>([\d,]+)</sup>", re.sub(r"<u>", "", raw)):
            first = sup.split(",")[0]
            authors.append({"name": _text(name).strip(" ,"), "org": _text(orgs.get(first, ""))})
        if not authors:
            authors = [{"name": n.strip(), "org": ""} for n in _text(raw).split(",") if n.strip()]
        abstract = _text((re.search(r'<p class="paper_abstract">(.*?)</p>', block, re.S) or [None, ""])[1])
        pid = (re.match(r"(\d+)", block) or [None, ""])[1]
        out.append({"id": f"{src}:{year}:{pid or title[:60]}", "src": src, "year": year, "date": day,
                    "session": session, "session_id": (re.search(r"form_session=(\d+)", url) or [None, ""])[1],
                    "title": title, "authors": authors[:30], "url": url, "abstract": abstract})
    return out


def fetch_conftool(conf: Dict[str, Any], year: int, http: Callable = _get) -> List[Dict[str, Any]]:
    edition = next(e for e in conf["editions"] if e["year"] == year)
    sessions: List[tuple] = []
    for day in edition["days"]:
        text = _page(http, f"{edition['base']}index.php?page=browseSessions&form_date={day}&presentations=show").replace("&amp;", "&")
        sessions += [(sid, day) for sid in re.findall(r"form_date=" + re.escape(day) + r"&form_session=(\d+)", text)]
    sessions = list(dict.fromkeys(sessions))
    if not sessions:
        raise RuntimeError("no sessions in the program")
    out = []
    for sid, day in sessions:
        url = f"{edition['base']}index.php?page=browseSessions&form_session={sid}"
        out += conftool_session(_page(http, url), url, conf["id"], year, day)
    return out


FETCHERS: Dict[str, Callable] = {"aea": fetch_aea, "conftool": fetch_conftool}


def years_of(conf: Dict[str, Any]) -> List[int]:
    return list(conf.get("years") or [e["year"] for e in conf.get("editions") or []])


def collect(conf: Dict[str, Any], store: Dict[str, Any], years: List[int], refresh: bool = False,
            http: Callable = _get, this_year: Optional[int] = None) -> List[Dict[str, Any]]:
    """Read the given years; finished meetings already stored are skipped unless refresh."""
    this_year = this_year or datetime.now(timezone.utc).year
    logs = []
    for year in years:
        stored = [it for it in store["items"] if it["src"] == conf["id"] and it["year"] == year]
        log = {"conference": conf["id"], "year": year, "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "new": 0}
        if stored and year < this_year and not refresh:
            log["skipped"] = len(stored)
            logs.append(log)
            continue
        try:
            found = FETCHERS[conf["kind"]](conf, year, http)
        except Exception as exc:  # one meeting failing must not stop the others
            log["error"] = f"{type(exc).__name__}: {exc}"[:300]
            logs.append(log)
            continue
        log["found"] = len(found)
        by_id = {it["id"]: it for it in stored}
        for record in found:
            old = by_id.get(record["id"])
            if old:  # programs change before the meeting: keep our lines, update what the program says
                for key in ("title", "authors", "session", "session_id", "date", "url"):
                    old[key] = record[key]
                continue
            store["items"].append(record)
            log["new"] += 1
        # A paper dropped from the program before the meeting is dropped here too.
        ids = {r["id"] for r in found}
        store["items"] = [it for it in store["items"] if not (it["src"] == conf["id"] and it["year"] == year and it["id"] not in ids)]
        logs.append(log)
    return logs


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--only", default="")
    parser.add_argument("--years", default="", help="comma-separated years (default: every year in sources.yaml)")
    parser.add_argument("--refresh", action="store_true", help="read finished meetings again")
    args = parser.parse_args(argv)
    confs = load_sources()
    if args.only:
        confs = [c for c in confs if c["id"] in set(args.only.split(","))]
    store = load_store()
    logs = []
    for conf in confs:
        years = [int(y) for y in args.years.split(",")] if args.years else years_of(conf)
        logs += collect(conf, store, [y for y in years if y in years_of(conf)], args.refresh)
    save_store(store)
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    with LOG_FILE.open("a", encoding="utf-8") as f:
        for line in logs:
            f.write(json.dumps(line, ensure_ascii=False) + "\n")
    names = {c["id"]: c["name"] for c in confs}
    print("| 会议 | 届次 | 新增 | 找到 | 说明 |\n|---|---|---|---|---|")
    for line in logs:
        note = line.get("error") or (f"已存档 {line['skipped']} 篇，跳过" if "skipped" in line else "")
        print(f"| {names[line['conference']]} | {line['year']} | {line['new']} | {line.get('found', '')} | {note} |")
    print(f"\n共 {len(store['items'])} 篇；待写说明 {sum(1 for it in store['items'] if 'keep' not in it)} 篇")
    return 0


if __name__ == "__main__":
    sys.exit(main())
