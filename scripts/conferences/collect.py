"""Collect the papers of finance conferences from their public programs.

    python -m scripts.conferences.collect [--only afa] [--years 2024,2025]

Reads scripts/conferences/sources.yaml and adds papers to data/conferences/items.json (one line per
conference and year to data/conferences/collect_log.jsonl).
  - AFA: the AFA's sessions in the AEA/ASSA program (one page up to 2020, paged after), then each
    session page: paper titles, authors with their institutions, abstract, paper link.
  - EFA: the ConfTool program, day by day, then each session.
  - CICF, and CFRC from 2023: the EditorialExpress program, one page per meeting: sessions, chair,
    each paper's authors with institutions, presenter and discussant (no abstracts).
  - CFRC 2016-2022: the Tsinghua conference site's program page (sessions, authors with institutions,
    discussants, paper links).
  - 中国金融学年会 (CFAM): the host university's program book (PDF, read with pdftotext): sessions,
    titles, author names, presenter and discussant with their institutions.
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
        kinds = {c["kind"]} | {e.get("kind") for e in c.get("editions") or [] if e.get("kind")}
        if not kinds <= set(FETCHERS):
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
    disc = re.search(rf"<section class={Q}discussants{Q}.*?</section>", text, re.S)
    # The AEA program lists a session's discussants together, not paper by paper.
    discussants = aea_people(disc.group(0), "discussant") if disc else []
    chair = aea_people(text, "presiding")
    time = _span(_text((re.search(rf"<span class={Q}time{Q}>(?:\s*<span[^>]*>\s*</span>)?(.*?)</span>", text, re.S) or [None, ""])[1]))
    out = []
    for block in re.split(rf"<article class={Q}paper{Q}", text)[1:]:
        # A paper ends at its </article>: the last one would otherwise run on into the session's
        # discussants below it and list them as its authors (653 AFA papers did before 12-28).
        block = block.split("</article>", 1)[0]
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
                    "url": urljoin(AEA, paper.group(1)) if paper else url, "abstract": plain(abstract),
                    "discussants": discussants, "discussant_level": "session", "chair": chair, "time": time})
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


def _span(text: str) -> str:
    """'1:00 PM - 3:00 PM (EST)' / '8:00 to 9:45' / '8:30-10:00' -> '1:00 PM–3:00 PM' / '8:00–9:45'."""
    text = re.sub(r"\s*\((?:[A-Z]{2,5}|[^)]*time[^)]*)\)\s*$", "", re.sub(r"\s+", " ", text or "").strip())
    return re.sub(r"\s*(?:-|–|—|~|to|至)\s*", "–", text, count=1).strip(" –")


def session_info(items: List[Dict[str, Any]], info: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Give each paper its session's chair and time ({session_id: {"chair": [...], "time": "..."}})."""
    for it in items:
        got = info.get(it["session_id"], {})
        it["chair"] = [c for c in got.get("chair") or [] if c and c.get("name")]
        it["time"] = got.get("time", "")
    return items


def aea_people(block: str, item_class: str) -> List[Dict[str, str]]:
    """Discussants (class "discussant") or chairs on an AEA session page: name and institution."""
    out = []
    for part in re.findall(rf"<(?:div|li) class={Q}{item_class}{Q}>(.*?)</(?:div|li)>\s*(?=<(?:div|li) class={Q}{item_class}|</section|</ul)", block, re.S):
        name = _text((re.search(rf"class={Q}name{Q}>(.*?)</", part, re.S) or [None, ""])[1])
        org = _text((re.search(rf"class={Q}organization{Q}>(.*?)</", part, re.S) or [None, ""])[1])
        if name:
            out.append({"name": name.rstrip(" ,"), "org": org})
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
                    "title": title, "authors": authors[:30], "url": url, "abstract": abstract, "discussants": [],
                    "chair": [], "time": ""})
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


# --------------------------------------------------------------------------
# EditorialExpress (CICF; CFRC from 2023)
# --------------------------------------------------------------------------

EE_MONTHS = {m: i + 1 for i, m in enumerate("january february march april may june july august september october november december".split())}


def _ee_person(fragment: str) -> Dict[str, str]:
    """'<a href=mailto:…>Name</a>, Institution' -> name and institution."""
    text = _text(fragment)
    name, _, org = text.partition(",")
    return {"name": name.strip(), "org": org.strip()}


def ee_program(text: str, src: str, year: int, url: str) -> List[Dict[str, Any]]:
    """Papers of an EditorialExpress program page ("Detailed List of Sessions")."""
    detail = text[text.find("Detailed List of Sessions"):]
    out = []
    for part in re.split(r'<tr bgcolor="lightgrey">', detail)[1:]:
        head = re.search(r'Session[^:<]*:\s*<a href="#ss_(\d+)">(.*?)</a>\s*<br>\s*([A-Za-z]+) (\d{1,2}), (\d{4})\s*([0-9:]+\s*to\s*[0-9:]+)?', part, re.S)
        if not head:
            continue
        sid, session = head.group(1), _text(head.group(2))
        month = EE_MONTHS.get(head.group(3).lower())
        day = f"{int(head.group(5)):04d}-{month:02d}-{int(head.group(4)):02d}" if month else f"{year}-07-01"
        chair = re.search(r"Session Chairs?:(.*?)</td>", part, re.S)
        chair = [_ee_person(c) for c in re.split(r"<br\s*/?>", chair.group(1)) if _text(c)] if chair else []
        time = _span(head.group(6) or "")
        for block in re.split(r"<tr><td align=left>&nbsp;<p></td>", part)[1:]:
            cells = re.findall(r"<td align=left>(.*?)(?=</td>|<tr>|$)", block, re.S)
            if not cells:
                continue
            title = _text(cells[0])
            by = next((c for c in cells if re.search(r"^\s*(?:&nbsp;)*\s*By\s", c)), "")
            if not title or not by:
                continue
            authors = []
            for line in re.split(r"<br\s*/?>", re.sub(r"^\s*(?:&nbsp;)*\s*By\s", "", by)):
                name, _, org = _text(line).partition(";")
                if name.strip():
                    authors.append({"name": name.strip(), "org": org.strip()})
            presenter = next((_ee_person(re.sub(r".*?Presented by:", "", c, flags=re.S | re.I)) for c in cells if re.search(r"Presented by:", c, re.I)), None)
            discussants = [_ee_person(d) for c in cells if "Discussant:" in c
                           for d in re.split(r"<br\s*/?>", re.sub(r".*?Discussant:", "", c, flags=re.S)) if _text(d)]
            link = re.search(r'href="(https?://editorialexpress\.com/cgi-bin/conference/download\.cgi\?[^"]+)"', cells[0])
            pid = (re.search(r"paper_id=(\d+)", link.group(1)) or [None, ""])[1] if link else ""
            out.append({"id": f"{src}:{year}:{pid or title[:60]}", "src": src, "year": year, "date": day,
                        "session": session, "session_id": sid, "title": title, "authors": authors[:30],
                        "url": html.unescape(link.group(1)) if link else url, "abstract": "",
                        "presenter": presenter, "discussants": discussants, "discussant_level": "paper",
                        "chair": chair, "time": time})
    return out


def fetch_editorialexpress(conf: Dict[str, Any], year: int, http: Callable = _get) -> List[Dict[str, Any]]:
    url = edition_of(conf, year)["url"]
    found = ee_program(_page(http, url), conf["id"], year, url)
    if not found:
        raise RuntimeError("no papers in the program page")
    return found


# --------------------------------------------------------------------------
# CFRC 2016-2022: the program page of the Tsinghua conference site
# --------------------------------------------------------------------------

_CFRC_DATE = re.compile(r"^(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,\s+([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})")
_NOT_A_SESSION = re.compile(r"Lunch|Dinner|Reception|Break|Keynote|Plenary|Opening|Ceremony|Award|Registration|Panel|Forum|论坛|开幕|午餐|晚宴", re.I)


def _cfrc_lines(text: str) -> List[str]:
    text = re.sub(r"<script.*?</script>|<style.*?</style>", "", text, flags=re.S)
    text = re.sub(r'<a [^>]*href="([^"]+\.pdf[^"]*)"[^>]*>', r" [[\1]] ", text)
    text = re.sub(r"</p>|<br\s*/?>|</tr>|</h\d>|</div>", "\n", text)
    text = html.unescape(re.sub(r"<[^>]+>", "", text)).replace("\xa0", " ").replace("\u200b", "")
    return [re.sub(r"\s+", " ", line).strip() for line in text.split("\n") if line.strip()]


def _cfrc_person(line: str) -> Optional[Dict[str, str]]:
    """'Jane Liu, Peking University' / '李 焰，中国人民大学' -> a person; a title -> None."""
    m = re.match(r"^([^,，]{2,40}?)\s*[,，]\s*(.+)$", line)
    if not m:
        return None
    name, org = m.group(1).strip(), m.group(2).strip()
    chinese = re.fullmatch(r"[\u4e00-\u9fa5·][\u4e00-\u9fa5· ]{0,6}", name)
    latin = re.fullmatch(r"(?:[A-Z][A-Za-z'’\-.]*\.?|\([A-Za-z.]+\)|[a-z]{1,3})(?: (?:[A-Z][A-Za-z'’\-.]*\.?|\([A-Za-z. ]+\)|van|von|de|der|da|di|le|la)){0,4}", name)
    if not (chinese or latin):
        return None
    # An institution, not a sentence: few words and no question.
    if len(org.split()) > 14 or "?" in org or "？" in org:
        return None
    return {"name": re.sub(r"\s+", "" if chinese else " ", name), "org": org}


def cfrc_program(text: str, src: str, year: int, url: str) -> List[Dict[str, Any]]:
    """Papers of a CFRC program page: date lines, then a session line, its chair, papers (title, then
    "Name, Institution" lines) and "Discussants:"."""
    out: List[Dict[str, Any]] = []
    day, session, sid, paper, mode = f"{year}-07-01", "", 0, None, ""
    info: Dict[str, Dict[str, Any]] = {}
    lines = _cfrc_lines(text)
    # Pages with an overview table first: the papers start at "PROGRAM DETAIL(S)".
    detail = any(re.match(r"PROGRAM DETAIL", line, re.I) for line in lines)
    started = False
    for line in lines:
        if re.match(r"PROGRAM DETAIL", line, re.I):
            started = True
            continue
        m = _CFRC_DATE.match(line)
        if m:
            month = EE_MONTHS.get(m.group(1).lower())
            day = f"{int(m.group(3)):04d}-{month:02d}-{int(m.group(2)):02d}" if month else day
            session, paper, mode = "", None, "session"
            started = started or not detail
            continue
        if not started:
            continue
        if mode == "session":
            session = re.sub(r"\s*-\s*Room\s*\S.*$|\s*-?\s*\b\d-\d{3}\b.*$", "", line).strip(" -")
            sid += 1
            mode = "skip" if _NOT_A_SESSION.search(session) else "chair"
            continue
        if mode == "skip":
            continue
        chair_line = re.match(r"^(?:Session Chairs?|Chairs?|分会议主席|主持人)\s*[:：]\s*(.*)$", line)
        if chair_line:
            mode = "chair"
            person = _cfrc_person(chair_line.group(1)) if chair_line.group(1) else None
            if person:
                info.setdefault(str(sid), {}).setdefault("chair", []).append(person)
            continue
        if re.match(r"^(?:Discussants?|点评人|评论人)\s*[:：]?\s*$", line):
            mode, paper = "discussants", None
            continue
        link = re.match(r"^\[\[([^\]]+)\]\]\s*(.*)$", line)
        title = (link.group(2) if link else line).strip()
        person = None if link else _cfrc_person(line)
        if mode == "discussants" and not person:
            # Several sessions share one time slot: a line after the discussants starts the next one.
            session = re.sub(r"\s*-\s*Room\s*\S.*$|\s*-?\s*\b\d-\d{3}\b.*$", "", line).strip(" -")
            sid += 1
            mode = "skip" if _NOT_A_SESSION.search(session) else "chair"
            continue
        if mode == "discussants":
            if person:
                n = sum(1 for it in out if it["session_id"] == str(sid) and it["year"] == year)
                for it in [it for it in out if it["session_id"] == str(sid) and it["year"] == year]:
                    it.setdefault("discussants", [])
                if n:
                    group = [it for it in out if it["session_id"] == str(sid) and it["year"] == year]
                    k = sum(len(it["discussants"]) for it in group)
                    if k < len(group):
                        group[k]["discussants"].append(person)
            continue
        if person and paper is not None:
            paper["authors"].append(person)
            continue
        if person and paper is None:  # the chair line above the first paper
            if mode == "chair":
                info.setdefault(str(sid), {}).setdefault("chair", []).append(person)
            continue
        if not title or len(title) < 8:
            continue
        paper = {"id": f"{src}:{year}:{sid}-{len(out) + 1}", "src": src, "year": year, "date": day,
                 "session": session, "session_id": str(sid), "title": title, "authors": [],
                 "url": urljoin(url, link.group(1)) if link else url, "abstract": "",
                 "discussants": [], "discussant_level": "paper"}
        out.append(paper)
        mode = "papers"
    return session_info([it for it in out if it["authors"]], info)


def fetch_cfrc_html(conf: Dict[str, Any], year: int, http: Callable = _get) -> List[Dict[str, Any]]:
    url = edition_of(conf, year)["url"]
    found = cfrc_program(_page(http, url), conf["id"], year, url)
    if not found:
        raise RuntimeError("no papers in the program page")
    return found


# --------------------------------------------------------------------------
# 中国金融学年会 (CFAM): the program book of each year's host (PDF)
# --------------------------------------------------------------------------

_CN_DATE = re.compile(r"(\d{1,2})\s*月\s*(\d{1,2})\s*日")


def _cn_person(text: str) -> Optional[Dict[str, str]]:
    """'吴冲锋 上海交通大学' / '王 垒 中国海洋大学' -> name and institution."""
    text = re.sub(r"\s+", " ", text).strip()
    m = re.match(r"^([\u4e00-\u9fa5·]{1,2}(?: ?[\u4e00-\u9fa5·]){0,3}|[A-Za-z][A-Za-z .\-']+?)\s+(\S.*)$", text)
    if not m:
        return {"name": text, "org": ""} if text else None
    return {"name": m.group(1).replace(" ", "") if re.match(r"[\u4e00-\u9fa5]", m.group(1)) else m.group(1).strip(),
            "org": m.group(2).strip()}


def _split_names(text: str) -> List[Dict[str, str]]:
    names = [n.strip(" 。.") for n in re.split(r"[;；,，、]", text) if n.strip(" 。.")]
    return [{"name": n.replace(" ", "") if re.fullmatch(r"[\u4e00-\u9fa5 ]+", n) else n, "org": ""} for n in names][:30]


def cfam_program(text: str, src: str, year: int, url: str, default_day: str) -> List[Dict[str, Any]]:
    """Papers of a CFAM program book, as pdftotext -layout text of one column. Three layouts:
      - "分会场 N：主题" header, numbered titles "1、 …", an author line, "报告人：名 单位"   (2025)
      - "主题" then "分会场N", "主持人：", "题 目：", "作 者：", "报告人：", "点评人："      (2024)
      - "分会场 N： 主题", "时间：… 主持人：", a title line, "作者：", "报告人：", "点评人："   (2026)
    """
    out: List[Dict[str, Any]] = []
    session, sid, day, paper, field = "", "", default_day, None, ""
    info: Dict[str, Dict[str, Any]] = {}
    prev = ""
    # 2026's two columns can break a person over lines: a name in two halves around the institution,
    # with the "点评人：" label after them. The pieces wait here for the label.
    pend_name, pend_org = "", ""
    labelled = False
    lines = text.splitlines()

    def next_line(n: int) -> str:
        return next((x for x in (_cfam_clean(y) for y in lines[n + 1:]) if x), "")

    for n, raw in enumerate(lines):
        line = _cfam_clean(raw)
        if sid and re.match(r"^(?:招聘会|附\s*录|参会须知|会务信息|交通指南)", line):  # the sessions are over
            break
        if not line or re.fullmatch(r"[-—–\s]*|\d{1,2}:\d{2}\s*[-—–]?\s*(\d{1,2}:\d{2})?|.*/ ?\d+ ?/|\d+", line):
            continue
        # 2024: the time and room column on the left comes through as lines of its own.
        if re.fullmatch(r"\d{1,2}月\d{1,2}日[上下]午|[A-Z]?\d{3,5}\s*教室|\d{1,2}:\d{2}\s*[-—–]\s*\d{1,2}:\d{2}", line):
            continue
        d = _CN_DATE.search(line)
        if d and re.match(r"^(?:时间|\d)", line):
            day = f"{year:04d}-{int(d.group(1)):02d}-{int(d.group(2)):02d}"
        head = re.match(r"^分会场\s*(\d+)\s*(?:[：:]\s*(.+))?$", line)
        if head:
            sid = head.group(1)
            session = (head.group(2) or prev).strip(" *")
            paper, field = None, ""
            continue
        # 2024: a session's subject stands on the line before its bare "分会场 N". From eight characters
        # on ("风险管理与保险1") it would pass for one more title of the session above.
        if not sid or re.fullmatch(r"分会场\s*\d+", next_line(n)):
            prev = line
            continue
        # The session's time and chair: "时间：10月25日 8:30-10:00  主持人：张三 南京大学" or lines of their own.
        if paper is None or field in ("主持人", "时间"):
            got = info.setdefault(sid, {})
            t = re.search(r"时\s*间\s*[：:]\s*(.*?)(?=主持人|地点|$)", line)
            if t and not got.get("time"):
                span = re.search(r"\d{1,2}[:：]\d{2}\s*[-—–~至]\s*\d{1,2}[:：]\d{2}", t.group(1))
                got["time"] = _span(span.group(0).replace("：", ":")) if span else ""
            c = re.search(r"主\s*持\s*人\s*[：:]\s*(.*?)(?=时间|地点|$)", line)
            if c and c.group(1).strip():
                got.setdefault("chair", []).extend(p for p in (_cn_person(x) for x in re.split(r"[;；、]", c.group(1)) if x.strip()) if p)
        m = re.match(r"^(题\s*目|作\s*者|报告人|点评人|主持人|时间|地点)\s*[：:]\s*(.*)$", line)
        key = re.sub(r"\s", "", m.group(1)) if m else ""
        value = m.group(2).strip() if m else ""
        numbered = re.match(r"^(\d{1,2})\s*[、.]\s*(.+)$", line)
        if paper is not None and not m and field in ("报告人", "点评人"):
            if _ORG_ONLY.fullmatch(line):
                pend_org = line
                continue
            if re.fullmatch(r"[\u4e00-\u9fa5·]{2,6}", line):
                pend_name += line
                continue
        if key == "题目" or numbered or (not m and field in ("", "报告人", "点评人", "主持人", "时间") and paper is None and _looks_like_title(line)) \
                or (not m and field in ("报告人", "点评人") and _looks_like_title(line)):
            title = value if key == "题目" else (numbered.group(2) if numbered else line)
            labelled = key == "题目"
            paper = {"id": f"{src}:{year}:{sid}-{sum(1 for it in out if it['session_id'] == sid) + 1}", "src": src,
                     "year": year, "date": day, "session": session, "session_id": sid, "title": title.strip(),
                     "authors": [], "url": url, "abstract": "", "discussants": [], "discussant_level": "paper"}
            out.append(paper)
            field = "题目"
            continue
        if paper is None:
            prev = line
            continue
        if key == "作者":
            paper["authors"] = _split_names(value)
            field = "作者"
        elif key == "报告人":
            paper["presenter"] = _cn_person(value)
            field = "报告人"
        elif key == "点评人":
            person = _cn_person(value) if value else ({"name": pend_name, "org": pend_org} if pend_name else None)
            pend_name, pend_org = "", ""
            if person:
                paper["discussants"].append(person)
            field = "点评人"
        elif key in ("主持人", "时间", "地点"):
            field = key
        elif field == "题目" and not paper["authors"] and labelled:
            paper["title"] = (paper["title"] + (" " if re.match(r"[A-Za-z]", line) else "") + line).strip()
        elif field == "题目" and not paper["authors"]:
            # 2025: the author line has no label; a long English title can wrap, and its second line
            # ("Learning Models") looks like names: the authors are the line just before "报告人".
            if _names_line(line) and not (_names_line(next_line(n)) and not re.match(r"^(?:报告人|点评人|作\s*者)", next_line(n))):
                paper["authors"] = _split_names(line)
                field = "作者"
            else:
                paper["title"] = (paper["title"] + (" " if re.match(r"[A-Za-z]", line) else "") + line).strip()
        prev = line
    return session_info([it for it in out if it["title"] and (it["authors"] or it.get("presenter"))], info)


_CFAM_HEADER = re.compile(r"中国金融学年会|Finance Annual Meeting|场地图|周年|^中国·\S+\s*\d*$|/ ?\d+ ?/")


def _cfam_clean(raw: str) -> str:
    """One line of a program book: control characters out, the 2024 left column (day, time, room)
    taken off where it ran into the line; page headers and footers become empty."""
    line = re.sub(r"\s+", " ", re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", raw)).strip()
    line = re.sub(r"^(?:\d{1,2}月\d{1,2}日[上下]午|\d{1,2}:\d{2}\s*[-—–]\s*\d{1,2}:\d{2}|[A-Z]?\d{3,5}\s*教室|[A-Z]\d{3,5})\s+(?=\S)", "", line)
    line = re.sub(r"\s+[A-Z]?\d{3,5}\s*教室(?=\s|$)", "", line).strip()
    return "" if _CFAM_HEADER.search(line) else line


_ORG_ONLY = re.compile(r"[\u4e00-\u9fa5（）()·]{2,30}(?:大学|学院|研究院|研究所|研究中心|银行|公司|交易所|分校)")
_TOKEN = r"(?:[A-Z][A-Za-z'’\-]*\.?|(?:[A-Z]\.){2,}|\([A-Za-z .]+\)|van|von|de|der|da|di)"
_NAME = re.compile(rf"[\u4e00-\u9fa5·]{{2,5}}|{_TOKEN}(?: {_TOKEN}){{0,4}}")


def _names_line(line: str) -> bool:
    """'Qiang Chen; Xinyi Song' / '刘春蕊; 史婉宁' / 'Xiaoxiao He': a line of author names only."""
    parts = [p.strip(" 。.等") for p in re.split(r"[;；,，、]", line) if p.strip(" 。.等")]
    return bool(parts) and all(_NAME.fullmatch(p) for p in parts) and (len(parts) > 1 or len(line) <= 30)


def _looks_like_title(line: str) -> bool:
    return len(line) >= 8 and not re.match(r"^(?:分会场|时间|地点|主持人|\d{1,2}\s*月)", line) and "教室" not in line


def pdf_text(data: bytes, columns: int = 1) -> str:
    """pdftotext -layout of a PDF; with two columns, each page's left half, then its right half."""
    import subprocess
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "program.pdf"
        path.write_bytes(data)
        if columns == 1:
            return subprocess.run(["pdftotext", "-layout", str(path), "-"], capture_output=True, check=True).stdout.decode("utf-8", "ignore")
        info = subprocess.run(["pdfinfo", str(path)], capture_output=True, check=True).stdout.decode("utf-8", "ignore")
        pages = int(re.search(r"Pages:\s+(\d+)", info).group(1))
        w, h = (float(x) for x in re.search(r"Page size:\s+([\d.]+) x ([\d.]+)", info).groups())
        parts = []
        for page in range(1, pages + 1):
            for x in (0, int(w / 2)):
                parts.append(subprocess.run(["pdftotext", "-layout", "-f", str(page), "-l", str(page), "-x", str(x), "-y", "0",
                                             "-W", str(int(w / 2) + 1), "-H", str(int(h) + 1), str(path), "-"],
                                            capture_output=True, check=True).stdout.decode("utf-8", "ignore"))
        return "\n".join(parts)


def fetch_cfam_pdf(conf: Dict[str, Any], year: int, http: Callable = _get) -> List[Dict[str, Any]]:
    import time
    edition = edition_of(conf, year)
    time.sleep(DELAY)
    data = http(edition["url"], BROWSER_UA).content
    text = pdf_text(data, int(edition.get("columns", 1)))
    start = text.find(edition["from"]) if edition.get("from") else 0
    found = cfam_program(text[max(start, 0):], conf["id"], year, edition["url"], edition.get("day", f"{year}-11-01"))
    if not found:
        raise RuntimeError("no papers in the program book")
    return found


# --------------------------------------------------------------------------
# 中国金融学年会 2015: the host's book, saved by the web archive. A narrow left column gives each session
# (分会场一 / name / date / time / room); the right one its chairs and papers, each a title, "Presented
# by: name, institution" and "Discussant: …". Authors are not listed.
# --------------------------------------------------------------------------

def pdf_strip(data: bytes, x: float, width: float, first: int = 1) -> str:
    """pdftotext -layout of one vertical strip of every page from `first` on."""
    import subprocess
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "program.pdf"
        path.write_bytes(data)
        info = subprocess.run(["pdfinfo", str(path)], capture_output=True, check=True).stdout.decode("utf-8", "ignore")
        pages = int(re.search(r"Pages:\s+(\d+)", info).group(1))
        h = float(re.search(r"Page size:\s+[\d.]+ x ([\d.]+)", info).group(1))
        return "\n".join(subprocess.run(["pdftotext", "-layout", "-f", str(p), "-l", str(p), "-x", str(int(x)), "-y", "0",
                                         "-W", str(int(width)), "-H", str(int(h) + 1), str(path), "-"],
                                        capture_output=True, check=True).stdout.decode("utf-8", "ignore")
                         for p in range(first, pages + 1))


def _en_person(text: str) -> Optional[Dict[str, str]]:
    """'Bo Liu, University of Electronic Science and Technology of China' / '王亚男, 复旦大学'."""
    text = re.sub(r"\s+", " ", text).strip(" ,，")
    if "," not in text:  # 'Feng He Tianjin University; …'
        m = re.match(r"^([A-Z][a-z]+(?: [A-Z][a-z-]+)?) (\S.*(?:Universit|Institute|College|School|Academy).*)$", text)
        if m:
            return {"name": m.group(1), "org": m.group(2)}
    name, _, org = text.partition(",")
    return {"name": name.strip(), "org": org.strip(" ,")} if name.strip() else None


def _cjk_spaces(text: str) -> str:
    """Drop the spaces Word left inside Chinese titles: '效率 吗？ ——来自' -> '效率吗？——来自'."""
    text = re.sub(r"\s+", " ", text).strip()
    return re.sub(r"(?<=[\u4e00-\u9fa5？，：；、。—“”])\s+(?=[\u4e00-\u9fa5？，：；、。—“”])", "", text)


def cfam_book_2015(left: str, right: str, src: str, year: int, url: str) -> List[Dict[str, Any]]:
    heads = []  # (number, name, date, time) in the order the sessions appear
    starts = [m.start() for m in re.finditer(r"(?m)^\s*分会场[零一二三四五六七八九十]+\s*$", left)]
    for a, b in zip(starts, starts[1:] + [len(left)]):
        lines = [l.strip() for l in left[a:b].splitlines() if l.strip()]
        num = _cn_number(lines[0].replace("分会场", "").strip())
        rest = lines[1:]
        day = next((l for l in rest if re.fullmatch(r"\d{1,2}-\d{1,2}", l)), "")
        span = next((l for l in rest if re.fullmatch(r"\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}", l)), "")
        name = "".join(l for l in rest[:rest.index(day)] if day) if day in rest else (rest[0] if rest else "")
        name = re.sub(r"(?<=[\u4e00-\u9fa5])\s*(\d+)$", r" \1", name)
        m, d = (int(x) for x in day.split("-")) if day else (11, 1)
        heads.append((num, name, f"{year}-{m:02d}-{d:02d}", _span(span)))
    blocks = re.split(r"主持人（Session Chairs）", right)[1:]
    if len(blocks) != len(heads):
        raise RuntimeError(f"{len(heads)} sessions in the left column, {len(blocks)} chairs lines")
    out, info = [], {}
    for (num, name, day, span), block in zip(heads, blocks):
        sid = str(num)
        lines = [l.strip() for l in block.splitlines() if l.strip() and not re.fullmatch(r"\d{1,3}", l.strip())]
        chair = [_en_person(c) for c in re.split(r"\s{2,}(?=\d+\.\s)", lines[0]) if c.strip()] if lines else []
        chair = [p for p in (_en_person(re.sub(r"^\d+\.\s*", "", c["name"] + ("," + c["org"] if c["org"] else ""))) for c in chair if c) if p]
        title, presenter, k = [], None, 0
        for line in lines[1:]:
            m = re.match(r"^(Presented by|Discussant)\s*[:：]\s*(.*)$", line, re.I)
            if not m:
                title.append(line)
                continue
            if m.group(1).lower().startswith("presented"):
                presenter = _en_person(m.group(2))
                continue
            text = ""
            for piece in title:
                text += (" " if text and re.search(r"[A-Za-z:,)]$", text) and re.match(r"[A-Za-z(]", piece) else "") + piece
            if text and presenter:
                k += 1
                out.append({"id": f"{src}:{year}:{sid}-{k}", "src": src, "year": year, "date": day, "session": name,
                            "session_id": sid, "title": _cjk_spaces(text), "authors": [], "url": url,
                            "abstract": "", "presenter": presenter, "discussants": [p for p in [_en_person(m.group(2))] if p],
                            "discussant_level": "paper"})
            title, presenter = [], None
        info[sid] = {"chair": chair, "time": span}
    return session_info(out, info)


def fetch_cfam_book_2015(conf: Dict[str, Any], year: int, http: Callable = _get) -> List[Dict[str, Any]]:
    import time
    edition = edition_of(conf, year)
    time.sleep(DELAY)
    data = http(edition["url"], BROWSER_UA).content
    split, first = float(edition.get("split", 160)), int(edition.get("first", 3))
    found = cfam_book_2015(pdf_strip(data, 0, split, first), pdf_strip(data, split, 596 - split, first),
                           conf["id"], year, edition.get("link") or edition["url"])
    if not found:
        raise RuntimeError("no papers in the program book")
    return found


# --------------------------------------------------------------------------
# 中国金融学年会 2020–2022: no program book survives; 学说 (51xueshuo.com) streamed every session and
# each stream's description is that session's program: chair, titles, authors, discussants.
# --------------------------------------------------------------------------

XUESHUO_API = "https://rtc-serve.51xueshuo.com/app/special/getSpecialDetailHome?specialCode={code}&liveOrder=time"
XUESHUO_LIVE = "https://www.51xueshuo.com/#/viewLive?planCode={code}"
_CN_DIGITS = {c: i for i, c in enumerate("零一二三四五六七八九")}
_PERSON_LABEL = re.compile(r"^(主持人|宣讲人|报告人|评论人|点评人|Chair|Presenter|Discussant)\s*[:：]\s*(.*)$", re.I)


def _cn_number(text: str) -> Optional[int]:
    """'65' / '六十五' / '十二' / '七' -> the number."""
    if text.isdigit():
        return int(text)
    if not text or any(c not in _CN_DIGITS and c != "十" for c in text):
        return None
    if "十" not in text:
        return _CN_DIGITS[text] if len(text) == 1 else None
    tens, _, ones = text.partition("十")
    return (_CN_DIGITS.get(tens, 1) if tens else 1) * 10 + (_CN_DIGITS.get(ones, 0) if ones else 0)


def _xs_person(text: str) -> Optional[Dict[str, str]]:
    """'吴桐桐（华南理工大学）' / '郭润东 首都经济贸易大学' / 'Tong Zhou, ShanghaiTech University'."""
    text = re.sub(r"\s+", " ", text).strip(" ,，")
    if not text:
        return None
    m = re.match(r"^(.+?)\s*[（(](.+)[）)]$", text)
    if m:
        return {"name": m.group(1).strip(), "org": m.group(2).strip()}
    if re.match(r"[A-Za-z]", text) and "," in text:
        name, _, org = text.partition(",")
        return {"name": name.strip(), "org": org.strip()}
    latin = re.match(r"^([A-Za-z][A-Za-z .\-']*?)\s*([\u4e00-\u9fa5].*)$", text)  # 'Hui Ding 中央财经大学'
    if latin:
        return {"name": latin.group(1).strip(), "org": latin.group(2).strip()}
    return _cn_person(text)


def _xs_names(line: str) -> List[Dict[str, str]]:
    """'田歌然 王晓文 吴卫星' / 'Xin Cheng, Evgeny Lyandres' / '宫迪 Tao Jiang,Zhao Li' -> authors."""
    out = []
    for piece in re.split(r"[,，、;；]|\s+and\s+|(?<=[a-z])\.\s+(?=[A-Z])", line):
        piece = piece.strip(" 。.")
        words = piece.split()
        if len(words) >= 5 and all(re.fullmatch(r"[A-Za-z][A-Za-z.\-']*", w) for w in words):
            # 'Jian Chen Guohao Tang Jiaquan Yao': given name, any initials ('M.'), surname, and again.
            while words:
                k = 1
                while k < len(words) - 1 and re.fullmatch(r"[A-Z]\.?", words[k]):
                    k += 1
                out.append(" ".join(words[:k + 1]))
                words = words[k + 1:]
            continue
        while piece:
            m = re.match(r"([\u4e00-\u9fa5·]{2,6})(?:\s+|$)", piece)
            if m:  # a Chinese name, then whatever follows
                out.append(m.group(1))
                piece = piece[m.end():].strip()
                continue
            nxt = re.search(r"\s[\u4e00-\u9fa5]", piece)
            out.append(piece[:nxt.start()].strip() if nxt else piece)
            piece = piece[nxt.start():].strip() if nxt else ""
    return [{"name": n, "org": ""} for n in out if n][:30]


def _xs_title(lines: List[str], numbered: bool) -> str:
    title = ""
    for line in lines:
        title += (" " if title and re.match(r"[A-Za-z(]", line) and re.search(r"[A-Za-z:,)]$", title) else "") + line
    # Some 2022 sessions number each paper by its submission ("185 住房公积金制度…", "246“乘风而起”…").
    m = re.match(r"^(\d{1,4})\s*", title)
    return title[m.end():].strip() if numbered and m and not 1900 <= int(m.group(1)) <= 2035 else title.strip()


def xueshuo_program(plans: List[Dict[str, Any]], src: str, year: int) -> List[Dict[str, Any]]:
    """Papers of one meeting from 学说's list of session streams (data.specialPlan). In a session the
    papers follow one another as: title line(s), an author line, 宣讲人/Presenter (2022 only), then
    评论人/点评人/Discussant, which ends the paper. Authors come without institutions: when no presenter
    is named (2020, 2021), an author who discusses another paper of the same session has that
    discussant line's institution."""
    out, info = [], {}
    for plan in plans:
        text = re.sub(r"</p>|<br\s*/?>", "\n", plan.get("remark") or "")
        lines = []
        for raw in text.split("\n"):
            line = re.sub(r"\s+", " ", re.sub(r"[\ufeff\u200b-\u200d]", "", html.unescape(re.sub(r"<[^>]+>", "", raw)))).strip()
            # A few 2022 lines run a discussant's institution into the next paper's number and title:
            # "点评人：胡金帅 厦门大学246“乘风而起”…": split before the number.
            glued = re.match(r"^((?:点评人|评论人|宣讲人)\s*[:：].*?[\u4e00-\u9fa5A-Za-z）)])(\d{1,4}\s*\S.*)$", line)
            parts = [glued.group(1), glued.group(2)] if glued else [line]
            # …and an author line into its presenter: "Jiatao Liu宣讲人：Jiatao Liu, …".
            parts = [q for part in parts for q in re.split(r"(?<=\S)\s*(?=(?:宣讲人|点评人|评论人)\s*[:：])", part)]
            lines += [q.strip() for q in parts if q.strip()]
        if not any(re.match(r"^(评论人|点评人|Discussant)\s*[:：]", l, re.I) for l in lines):
            continue  # the opening, keynotes and editors' forums
        name = plan.get("planName") or ""
        topic = re.split(r"[:：]", name, maxsplit=1)[-1].strip()
        num = re.search(r"分会场\s*([0-9零一二三四五六七八九十]+)", name)
        sid = str(_cn_number(num.group(1)) if num and _cn_number(num.group(1)) is not None else plan.get("planCode"))
        start = str(plan.get("startTime") or "")
        chair, span, papers, buf, presenter = [], "", [], [], None
        for line in lines:
            if re.match(r"^议\s*题\s*[:：]", line) or line == topic or "直播专题页" in line or line.startswith("http") \
                    or re.fullmatch(r"\d{1,2}\s*月\s*\d{1,2}\s*日", line):
                continue
            when = re.fullmatch(r"(?:\d{1,2}\s*月\s*\d{1,2}\s*日\s*)?(\d{1,2}:\d{2}\s*[-–—~至]\s*\d{1,2}:\d{2})", line)
            if when:
                span = _span(when.group(1))
                continue
            m = _PERSON_LABEL.match(line)
            if not m:
                buf.append(line)
                continue
            label, person = m.group(1).lower(), _xs_person(m.group(2))
            if label in ("主持人", "chair"):
                chair += [person] if person else []
            elif label in ("宣讲人", "报告人", "presenter"):
                presenter = person
            elif len(buf) >= 2 and person:
                papers.append({"title": buf[:-1], "authors": _xs_names(buf[-1]),
                               "presenter": presenter, "discussants": [person]})
                buf, presenter = [], None
            else:
                buf, presenter = [], None  # a discussant line with no paper before it: skip, never guess
        numbered = sum(bool(re.match(r"\d{1,4}\s*\S", p["title"][0])) for p in papers) > len(papers) / 2
        known = {d["name"]: d["org"] for p in papers for d in p["discussants"] if d["org"]}
        for k, p in enumerate(papers, 1):
            if not p["presenter"]:
                p["authors"] = [{"name": a["name"], "org": known.get(a["name"], "")} for a in p["authors"]]
            out.append({"id": f"{src}:{year}:{sid}-{k}", "src": src, "year": year, "date": start[:10],
                        "session": topic, "session_id": sid, "authors": p["authors"],
                        "title": _xs_title(p["title"], numbered),
                        "url": XUESHUO_LIVE.format(code=plan.get("planCode")), "abstract": "",
                        "discussants": p["discussants"], "discussant_level": "paper",
                        **({"presenter": p["presenter"]} if p["presenter"] else {})})
        info[sid] = {"chair": chair, "time": span or start[11:16]}
    return session_info([it for it in out if it["title"] and it["authors"]], info)


def _xueshuo_get(url: str) -> Any:
    """学说's API answers anonymous requests that carry the web client's headers."""
    import requests
    r = requests.get(url, timeout=40, headers={"User-Agent": BROWSER_UA, "token": "", "source": "1", "deviceBrand": "web",
                                               "deviceMod": "web", "Origin": "https://www.51xueshuo.com",
                                               "Referer": "https://www.51xueshuo.com/"})
    r.raise_for_status()
    return r.json()


def fetch_xueshuo(conf: Dict[str, Any], year: int, http: Callable = _get) -> List[Dict[str, Any]]:
    import time
    edition = edition_of(conf, year)
    time.sleep(DELAY)
    body = _xueshuo_get(XUESHUO_API.format(code=edition["special"]))
    found = xueshuo_program((body.get("data") or {}).get("specialPlan") or [], conf["id"], year)
    if not found:
        raise RuntimeError("no papers in the session streams")
    return found


FETCHERS: Dict[str, Callable] = {"aea": fetch_aea, "conftool": fetch_conftool, "editorialexpress": fetch_editorialexpress,
                                 "cfrc_html": fetch_cfrc_html, "cfam_pdf": fetch_cfam_pdf, "xueshuo": fetch_xueshuo,
                                 "cfam_book_2015": fetch_cfam_book_2015}


def edition_of(conf: Dict[str, Any], year: int) -> Dict[str, Any]:
    """One meeting's settings: its line under editions, or the conference's own (url with {year})."""
    for e in conf.get("editions") or []:
        if e["year"] == year:
            return {"kind": conf.get("kind"), **e}
    return {"kind": conf.get("kind"), "url": str(conf.get("url", "")).replace("{year}", str(year))}


def years_of(conf: Dict[str, Any]) -> List[int]:
    return sorted(set(conf.get("years") or []) | {e["year"] for e in conf.get("editions") or []})


_MISREAD_SESSION = re.compile(r"点评人\s*[：:]|时间\s*\d{1,2}月\d{1,2}日")


def collect(conf: Dict[str, Any], store: Dict[str, Any], years: List[int], refresh: bool = False,
            http: Callable = _get, this_year: Optional[int] = None) -> List[Dict[str, Any]]:
    """Read the given years; finished meetings already stored are skipped unless refresh."""
    this_year = this_year or datetime.now(timezone.utc).year
    logs = []
    for year in years:
        stored = [it for it in store["items"] if it["src"] == conf["id"] and it["year"] == year]
        log = {"conference": conf["id"], "year": year, "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "new": 0}
        # Read once more when the stored papers predate a field added later (discussants, chair: 12-13)
        # or a session was named after the program line above its subject (中国金融学年会 2024, 12-30).
        complete = all("discussants" in it and "chair" in it and not _MISREAD_SESSION.match(it.get("session") or "") for it in stored)
        if stored and year < this_year and not refresh and complete:
            log["skipped"] = len(stored)
            logs.append(log)
            continue
        try:
            found = FETCHERS[edition_of(conf, year)["kind"]](conf, year, http)
        except Exception as exc:  # one meeting failing must not stop the others
            log["error"] = f"{type(exc).__name__}: {exc}"[:300]
            logs.append(log)
            continue
        log["found"] = len(found)
        by_id = {it["id"]: it for it in stored}
        for record in found:
            old = by_id.get(record["id"])
            if old:  # programs change before the meeting: keep our lines, update what the program says
                for key in ("title", "authors", "session", "session_id", "date", "url", "presenter", "discussants", "discussant_level", "chair", "time"):
                    if key in record:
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
