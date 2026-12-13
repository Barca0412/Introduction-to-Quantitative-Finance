"""Collect the papers top finance journals published in the last year.

    python -m scripts.journals.collect [--days 365] [--only jf,jryj]

Reads scripts/journals/sources.yaml and adds new papers to data/journals/items.json (one line per
journal to data/journals/collect_log.jsonl).
  - Overseas journals: the Crossref API by ISSN (cursor paging). Abstracts Crossref lacks (JFE,
    Quantitative Finance) come from OpenAlex when OPENALEX_API_KEY is set (the radar's key).
  - Chinese journals on Magtech sites (金融研究): the current issue, then earlier issues, then
    each article page (title, authors, publish date, abstract in its metadata and page).
The abstract is kept only until describe.py has written the Chinese summary; it is never put on
the site. The User-Agent names the site; no e-mail address is sent.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import quote, urljoin

import requests
import yaml

ROOT = Path(__file__).resolve().parents[2]
SOURCES_FILE = Path(__file__).with_name("sources.yaml")
DATA_DIR = ROOT / "data" / "journals"
ITEMS_FILE = DATA_DIR / "items.json"
LOG_FILE = DATA_DIR / "collect_log.jsonl"
API_UA = "FinPaperRadar-journals/0.1 (+https://quant.hfthnu.com)"
BROWSER_UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
DELAY = 1.0
MAX_ISSUES = 14         # Magtech: issues read back from the current one
# Not papers: front matter, corrections, notices.
NOT_PAPER = re.compile(r"^(front ?matter|back ?matter|back matter|issue information|cover|editorial board|masthead|erratum|errata|"
                       r"corrigendum|correction|retraction|expression of concern|announcement|call for papers|"
                       r"report of the|minutes of|index to volume|acknowledg|in memoriam|obituary|editor'?s note|"
                       r"referees|reviewers|table of contents)", re.I)
# Notices that keep the paper's title: "… — CORRIGENDUM", "Correction to: …", "Retraction notice".
NOTICE = re.compile(r"\b(corrigendum|erratum|errata|retraction|retracted|correction to|expression of concern)\b", re.I)


def load_sources(path: Path = SOURCES_FILE) -> List[Dict[str, Any]]:
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    out = data.get("journals") or []
    ids = [j["id"] for j in out]
    if len(ids) != len(set(ids)):
        raise SystemExit("sources.yaml: duplicate id")
    for j in out:
        for key in ("id", "name", "name_en", "group", "kind"):
            if not j.get(key):
                raise SystemExit(f"sources.yaml {j.get('id')}: missing {key}")
        if j["kind"] not in FETCHERS or j["group"] not in ("overseas", "domestic", "conference"):
            raise SystemExit(f"sources.yaml {j['id']}: bad kind or group")
        if j["kind"] == "crossref" and not j.get("issn"):
            raise SystemExit(f"sources.yaml {j['id']}: crossref needs issn")
        j.setdefault("home", f"https://portal.issn.org/resource/ISSN/{j.get('issn', '')}")
    return out


def load_store(path: Path = ITEMS_FILE) -> Dict[str, Any]:
    if not path.exists():
        return {"items": []}
    return {"items": json.loads(path.read_text(encoding="utf-8")).get("items") or []}


def save_store(store: Dict[str, Any], path: Path = ITEMS_FILE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    store["items"].sort(key=lambda it: (it["date"], it["id"]), reverse=True)
    path.write_text(json.dumps(store, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def plain(text: Any, limit: int = 4000) -> str:
    """JATS / HTML -> plain text."""
    s = re.sub(r"<[^>]+>", " ", html.unescape(str(text or "")))
    s = re.sub(r"\s+", " ", s).strip()
    s = re.sub(r"^(abstract|summary)[:.\s]+", "", s, flags=re.I)
    return s[:limit]


def _get(url: str, ua: str = API_UA, tries: int = 3) -> requests.Response:
    for n in range(tries):
        try:
            r = requests.get(url, headers={"User-Agent": ua}, timeout=40)
            if r.status_code in (429, 500, 502, 503, 504) and n < tries - 1:
                time.sleep(3 * (n + 1))
                continue
            r.raise_for_status()
            return r
        except requests.RequestException:
            if n == tries - 1:
                raise
            time.sleep(3 * (n + 1))
    raise RuntimeError("unreachable")


# --------------------------------------------------------------------------
# Crossref
# --------------------------------------------------------------------------

def _day(item: Dict[str, Any], key: str) -> Optional[str]:
    parts = ((item.get(key) or {}).get("date-parts") or [[]])[0]
    if not parts or not parts[0]:
        return None
    y, m, d = (list(parts) + [1, 1])[:3]
    return f"{int(y):04d}-{int(m or 1):02d}-{int(d or 1):02d}"


def _exact(item: Dict[str, Any], key: str) -> bool:
    """The date has a day, not only a year or a month."""
    return len(((item.get(key) or {}).get("date-parts") or [[]])[0]) >= 3


def crossref_date(item: Dict[str, Any], today: Optional[date] = None) -> Optional[str]:
    """When the paper came out online. Some publishers give only the issue date (Elsevier: 2027-01 in
    December 2026; Econometrica: just 2026): when the date lies ahead or has no day, use the day the DOI
    was registered, i.e. when the online version appeared."""
    today = (today or datetime.now(timezone.utc).date()).isoformat()
    for key in ("published-online", "published-print", "issued", "published"):
        day = _day(item, key)
        if day and _exact(item, key) and day <= today:
            return day
    created = _day(item, "created")
    if created:
        return created
    printed = next((d for d in (_day(item, k) for k in ("published-online", "published-print", "issued", "published")) if d), None)
    return printed


def crossref_record(item: Dict[str, Any], src: str) -> Optional[Dict[str, Any]]:
    title = plain((item.get("title") or [""])[0], 400)
    doi = (item.get("DOI") or "").lower()
    day = crossref_date(item)
    if not title or not doi or not day or NOT_PAPER.search(title) or NOTICE.search(title):
        return None
    authors = [" ".join(x for x in (a.get("given"), a.get("family")) if x) or a.get("name", "") for a in item.get("author") or []]
    return {"id": f"doi:{doi}", "src": src, "title": title, "authors": [a for a in authors if a][:30], "date": day,
            "url": f"https://doi.org/{doi}", "doi": doi, "abstract": plain(item.get("abstract"))}


def fetch_crossref(journal: Dict[str, Any], since: date, http: Callable = _get) -> List[Dict[str, Any]]:
    base = (f"https://api.crossref.org/journals/{journal['issn']}/works?filter=from-pub-date:{since.isoformat()},"
            f"type:journal-article&rows=200&select=DOI,title,author,published-online,published-print,issued,published,created,abstract")
    cursor, out, pages = "*", [], 0
    while pages < 40:
        data = http(f"{base}&cursor={quote(cursor)}").json()["message"]
        pages += 1
        out += [r for r in (crossref_record(i, journal["id"]) for i in data.get("items") or []) if r]
        cursor = data.get("next-cursor")
        if not data.get("items") or not cursor:
            break
        time.sleep(0.5)
    return [r for r in out if r["date"] >= since.isoformat()]


def openalex_abstracts(items: List[Dict[str, Any]], http: Callable = _get) -> int:
    """Fill missing abstracts from OpenAlex (inverted index), 50 DOIs per request."""
    key = os.environ.get("OPENALEX_API_KEY", "").strip()
    todo = [it for it in items if not it.get("abstract") and it.get("doi")]
    if not key or not todo:
        return 0
    filled = 0
    for n in range(0, len(todo), 50):
        batch = todo[n:n + 50]
        url = ("https://api.openalex.org/works?per-page=50&select=doi,abstract_inverted_index&filter=doi:"
               + "|".join(quote(it["doi"], safe="/.:") for it in batch) + f"&api_key={key}")
        try:
            results = http(url).json().get("results") or []
        except Exception:
            continue  # the key is in the URL: never print the error message
        by_doi = {str(r.get("doi") or "").lower().replace("https://doi.org/", ""): r.get("abstract_inverted_index") for r in results}
        for it in batch:
            index = by_doi.get(it["doi"])
            if index:
                words = sorted((pos, w) for w, places in index.items() for pos in places)
                it["abstract"] = plain(" ".join(w for _, w in words))
                filled += 1
        time.sleep(0.3)
    return filled


# --------------------------------------------------------------------------
# Magtech sites (金融研究): current issue -> earlier issues -> article pages
# --------------------------------------------------------------------------

def _meta(text: str, name: str) -> str:
    m = re.search(rf'<meta[^>]+name="{re.escape(name)}"[^>]+content="([^"]*)"', text)
    return html.unescape(m.group(1)).strip() if m else ""


def magtech_article(text: str, url: str, src: str) -> Optional[Dict[str, Any]]:
    title = _meta(text, "citation_title")
    # Some issues leave the publication date empty: then the date printed on the page (出版日期),
    # then the online date.
    printed = re.search(r"出版日期(?:&nbsp;|\s|:|：)*(20\d\d-\d\d-\d\d)", text)
    day = (_meta(text, "citation_publication_date") or _meta(text, "DC.Date") or (printed.group(1) if printed else "")
           or _meta(text, "citation_online_date"))
    if not title or not re.match(r"20\d\d-\d\d-\d\d", day):
        return None
    authors = [a.strip() for a in re.split(r"[,，;；]", _meta(text, "citation_authors")) if a.strip()]
    abstract = ""
    for m in re.finditer(r'class="J_zhaiyao"[^>]*>(.*?)</td>', text, re.S):
        block = plain(m.group(1))
        if block.startswith("摘要"):
            abstract = block[2:].lstrip(" :：")
            break
    return {"id": f"url:{url}", "src": src, "title": plain(title, 400), "authors": authors[:30], "date": day[:10],
            "url": url, "doi": "", "abstract": abstract}


def fetch_magtech(journal: Dict[str, Any], since: date, http: Callable = _get, known: Optional[set] = None) -> List[Dict[str, Any]]:
    config = journal["config"]
    get = lambda u: _page(http, u)
    current = get(config["current"])
    # The current issue page links the issue before it (volumn_N); read the current page, then N, N-1, …
    numbers = [int(x) for x in re.findall(r"volumn/volumn_(\d+)\.shtml", current)]
    if not numbers:
        raise RuntimeError("no issue link on the current issue page")
    newest, out, known = max(numbers), [], set(known or ())  # a copy: the caller checks its own set
    # Issue numbers have gaps (volumn_139 does not exist): skip missing pages, stop after MAX_ISSUES read.
    pages, read = [None] + list(range(newest, max(newest - 3 * MAX_ISSUES, 0), -1)), 0
    for n in pages:
        if read >= MAX_ISSUES:
            break
        try:
            page = current if n is None else get(f"{config['base']}/CN/volumn/volumn_{n}.shtml")
        except requests.RequestException:
            continue
        links = sorted(set(re.findall(r"/CN/abstract/abstract\d+\.shtml", page)))
        if not links:
            continue  # not an issue page of this journal
        read += 1
        dates = []
        for path in links:
            url = urljoin(config["base"], path)
            if f"url:{url}" in known:
                continue
            known.add(f"url:{url}")
            record = magtech_article(get(url), url, journal["id"])
            if record:
                dates.append(record["date"])
                if record["date"] >= since.isoformat():
                    out.append(record)
        if dates and max(dates) < since.isoformat():
            break  # this whole issue is older than the window
    return out


def _page(http: Callable, url: str) -> str:
    time.sleep(DELAY)
    r = http(url, BROWSER_UA)
    r.encoding = r.apparent_encoding or "utf-8"
    return r.text


# --------------------------------------------------------------------------
# Conferences. A paper's date is the day the meeting opens; its link is the program entry.
# --------------------------------------------------------------------------

def _text(fragment: str) -> str:
    return plain(re.sub(r"<[^>]+>", " ", fragment or ""), 4000)


def aea_session(text: str, url: str, src: str, opens: str) -> List[Dict[str, Any]]:
    """Papers of one session page of the AEA/ASSA program (title, authors, abstract, paper page)."""
    out = []
    for block in re.split(r"<article class='paper'", text)[1:]:
        title = _text((re.search(r"<h3 class='paper-title'>(.*?)</h3>", block, re.S) or [None, ""])[1])
        if not title:
            continue
        authors = [_text(a) for a in re.findall(r'<div class="name">(.*?)</div>', block, re.S)]
        abstract = re.search(r"class=['\"][^'\"]*abstract[^'\"]*['\"][^>]*>(.*?)</(?:div|section)>", block, re.S)
        paper = re.search(r'href="(/conference/\d+/preliminary/paper/[^"]+)"', block)
        link = urljoin("https://www.aeaweb.org", paper.group(1)) if paper else url
        out.append({"id": f"conf:{src}:{link if paper else url + '#' + title[:60]}", "src": src, "title": title,
                    "authors": [a for a in authors if a][:30], "date": opens, "url": link, "doi": "",
                    "abstract": _aea_abstract(abstract.group(1)) if abstract else "", "conf": 1})
    return out


def _aea_abstract(fragment: str) -> str:
    """The abstract block also holds the buttons: drop "View Abstract", "Download Preview (PDF, 2 MB)"."""
    text = re.sub(r"Download Preview \([^)]*\)|View Abstract", " ", _text(fragment))
    text = re.sub(r"^\s*Abstract\s+", "", text.strip())
    return plain(text)


def fetch_aea(journal: Dict[str, Any], since: date, http: Callable = _get) -> List[Dict[str, Any]]:
    """The AFA's sessions in the AEA/ASSA preliminary program: every list page, keep the sessions
    hosted by the association, then read each session page."""
    config = journal["config"]
    base = f"https://www.aeaweb.org/conference/{config['year']}/preliminary"
    get = lambda u: _page(http, u)
    sessions, page = [], 1
    while page <= 40:
        text = get(f"{base}?page={page}&per-page=50")
        for chunk in re.split(r"(?=<article class=['\"]session)", text)[1:]:
            host = re.search(r"<span class='association-name'>([^<]+)</span>", chunk)
            sid = re.search(r"preliminary/(\d+)\?", chunk)
            if host and sid and host.group(1).strip() == config["host"]:
                sessions.append(sid.group(1))
        if f"page={page + 1}&" not in text.replace("&amp;", "&"):
            break
        page += 1
    out = []
    for sid in dict.fromkeys(sessions):
        url = f"{base}/{sid}"
        out += aea_session(get(url), url, journal["id"], config["opens"])
    if not sessions:
        raise RuntimeError("no sessions of the association in the program")
    return out


def conftool_session(text: str, url: str, src: str, opens: str) -> List[Dict[str, Any]]:
    out = []
    for block in re.split(r"<div id='paperID", text)[1:]:
        title = _text((re.search(r'<p class="paper_title">(.*?)</p>', block, re.S) or [None, ""])[1])
        if not title:
            continue
        authors = _text((re.search(r'<p class="paper_author">(.*?)</p>', block, re.S) or [None, ""])[1])
        authors = [re.sub(r"[\d,]+$", "", a).strip() for a in re.split(r",\s*(?=[^\d])", re.sub(r"\s*\d+(?:,\d+)*\s*(?=,|$)", "", authors))]
        abstract = _text((re.search(r'<p class="paper_abstract">(.*?)</p>', block, re.S) or [None, ""])[1])
        pid = re.match(r"(\d+)", block)
        out.append({"id": f"conf:{src}:{pid.group(1) if pid else title[:60]}", "src": src, "title": title,
                    "authors": [a for a in authors if a][:30], "date": opens, "url": url, "doi": "",
                    "abstract": abstract, "conf": 1})
    return out


def fetch_conftool(journal: Dict[str, Any], since: date, http: Callable = _get) -> List[Dict[str, Any]]:
    """EFA: each day's program lists its sessions; each session page has the papers."""
    config = journal["config"]
    get = lambda u: _page(http, u)
    sessions: List[str] = []
    for day in config["days"]:
        text = get(f"{config['base']}index.php?page=browseSessions&form_date={day}&presentations=show").replace("&amp;", "&")
        sessions += re.findall(r"form_date=" + re.escape(day) + r"&form_session=(\d+)", text)
    sessions = list(dict.fromkeys(sessions))
    if not sessions:
        raise RuntimeError("no sessions in the program")
    out = []
    for sid in sessions:
        url = f"{config['base']}index.php?page=browseSessions&form_session={sid}"
        out += conftool_session(get(url), url, journal["id"], config["opens"])
    return out


FETCHERS: Dict[str, Callable] = {"crossref": fetch_crossref, "magtech": fetch_magtech, "aea": fetch_aea, "conftool": fetch_conftool}


def collect_journal(journal: Dict[str, Any], store: Dict[str, Any], since: date, http: Callable = _get) -> Dict[str, Any]:
    known = {it["id"] for it in store["items"]}
    log = {"journal": journal["id"], "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "new": 0}
    try:
        if journal["kind"] == "magtech":
            found = fetch_magtech(journal, since, http, known)
        else:
            found = FETCHERS[journal["kind"]](journal, since, http)
    except Exception as exc:  # one journal failing must not stop the others
        log["error"] = f"{type(exc).__name__}: {exc}"[:300]
        return log
    log["found"] = len(found)
    if journal["kind"] == "crossref":
        # Crossref returns the whole window: a stored paper it no longer returns is outside it by
        # the date rule (e.g. online more than a year ago, in print only now). Drop it.
        ids = {r["id"] for r in found}
        before = len(store["items"])
        store["items"] = [it for it in store["items"] if it["src"] != journal["id"] or it["id"] in ids]
        log["dropped"] = before - len(store["items"])
    by_id = {it["id"]: it for it in store["items"]}
    for record in found:
        if record["id"] in known:
            old = by_id.get(record["id"])
            if old and old.get("date") != record["date"]:
                old["date"] = record["date"]  # the date rule changed, or the publisher fixed the date
            continue
        known.add(record["id"])
        record["fetched"] = log["at"]
        store["items"].append(record)
        log["new"] += 1
    return log


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--days", type=int, default=365)
    parser.add_argument("--only", default="")
    args = parser.parse_args(argv)
    journals = load_sources()
    if args.only:
        journals = [j for j in journals if j["id"] in set(args.only.split(","))]
    since = datetime.now(timezone.utc).date() - timedelta(days=args.days)
    store = load_store()
    logs = [collect_journal(j, store, since) for j in journals]
    filled = openalex_abstracts([it for it in store["items"] if "keep" not in it])
    save_store(store)
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    with LOG_FILE.open("a", encoding="utf-8") as f:
        for line in logs:
            f.write(json.dumps(line, ensure_ascii=False) + "\n")
    names = {j["id"]: j["name"] for j in journals}
    print("| 期刊 | 新增 | 找到 | 问题 |\n|---|---|---|---|")
    for line in logs:
        print(f"| {names[line['journal']]} | {line['new']} | {line.get('found', '')} | {line.get('error', '')} |")
    pending = [it for it in store["items"] if "keep" not in it]
    print(f"\n共 {len(store['items'])} 篇；待写说明 {len(pending)} 篇，其中没有摘要 {sum(1 for it in pending if not it.get('abstract'))} 篇"
          f"（这次从 OpenAlex 补了 {filled} 篇）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
