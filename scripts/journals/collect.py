"""Collect the papers top finance journals publish: new ones within the window, stored ones kept for good.

    python -m scripts.journals.collect [--days 365] [--only jf,jryj]

Reads scripts/journals/sources.yaml and adds new papers to data/journals/items.json (one line per
journal to data/journals/collect_log.jsonl).
  - Overseas journals: the Crossref API by ISSN (cursor paging). Abstracts Crossref lacks (JFE,
    Quantitative Finance) come from OpenAlex when OPENALEX_API_KEY is set (the radar's key).
  - Chinese journals on Magtech sites (金融研究): the current issue, then earlier issues, then
    each article page (title, authors, publish date, abstract in its metadata and page).
  - Chinese journals on the newer Magtech template (世界经济, kind magtech2): the list of issues,
    each issue page, then each article page (its metadata).
  - Chinese journals on the ajcass sites (中国工业经济, kind ajcass): the contents of each monthly
    issue, then each article page. The page prints no date: the day the journal put the paper's
    full text online is used (it is in the file's name).
A paper that is kept keeps its abstract for its page (abstracts.py); a dropped one loses it.
The User-Agent names the site; no e-mail address is sent.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
import time
import unicodedata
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
OLDER_ISSUES = 3        # Magtech: stop after this many issues older than the window
MAX_ISSUES = 14         # Magtech: issues read back from the current one, for the one-year window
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
        if j["kind"] not in FETCHERS or j["group"] not in ("overseas", "domestic"):
            raise SystemExit(f"sources.yaml {j['id']}: bad kind or group")
        if j["kind"] == "crossref" and not j.get("issn"):
            raise SystemExit(f"sources.yaml {j['id']}: crossref needs issn")
        if j["kind"] == "relay" and not (j.get("config") or {}).get("url"):
            raise SystemExit(f"sources.yaml {j['id']}: relay needs config.url")
        if j["kind"] not in ("crossref", "relay", "stored") and not (j.get("config") or {}).get("base"):
            raise SystemExit(f"sources.yaml {j['id']}: needs config.base")
        j.setdefault("home", f"https://portal.issn.org/resource/ISSN/{j.get('issn', '')}")
    return out


def window_start(journal: Dict[str, Any], since: date) -> date:
    """The first day collected for a journal: the rolling window's, or the journal's own `since` in
    sources.yaml when that is earlier (the Chinese journals are kept from 2023-10 on)."""
    own = journal.get("since")
    if not own:
        return since
    return min(since, own if isinstance(own, date) else date.fromisoformat(str(own)))


def _issue_cap(since: date, today: Optional[date] = None) -> int:
    """How many issues may be read back: a monthly journal has one a month, plus a little room."""
    today = today or datetime.now(timezone.utc).date()
    return max(MAX_ISSUES, (today.year - since.year) * 12 + today.month - since.month + 8)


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
    if not todo:
        return 0
    filled = 0
    for n in range(0, len(todo), 50):
        batch = todo[n:n + 50]
        url = ("https://api.openalex.org/works?per-page=50&select=doi,abstract_inverted_index&filter=doi:"
               + "|".join(quote(it["doi"], safe="/.:") for it in batch) + (f"&api_key={key}" if key else ""))
        try:
            results = http(url).json().get("results") or []
        except Exception:
            continue  # the key may be in the URL: never print the error message
        by_doi = {str(r.get("doi") or "").lower().replace("https://doi.org/", ""): r.get("abstract_inverted_index") for r in results}
        for it in batch:
            index = by_doi.get(it["doi"].lower())
            if index:
                words = sorted((pos, w) for w, places in index.items() for pos in places)
                it["abstract"] = plain(" ".join(w for _, w in words))
                filled += 1
        time.sleep(0.3)
    return filled


# --------------------------------------------------------------------------
# Magtech sites (金融研究): current issue -> earlier issues -> article pages
# --------------------------------------------------------------------------

def _name_key(name: str) -> str:
    return re.sub(r"[^a-z]", "", unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower())


def openalex_orgs(items: List[Dict[str, Any]], http: Callable = _get) -> Dict[str, int]:
    """Institutions for the papers that have a DOI and none yet (item["orgs"], in the authors'
    order), from OpenAlex's author records, 50 DOIs per request. OpenAlex names the institution it
    matched each author's affiliation line to ("Cornell University"): up to three per author. A paper
    OpenAlex does not have yet, or gives no institution for, is left as it is and asked again later."""
    key = os.environ.get("OPENALEX_API_KEY", "").strip()
    todo = [it for it in items if it.get("doi") and "orgs" not in it and it.get("authors")]
    got = {"asked": len(todo), "with_orgs": 0}
    for n in range(0, len(todo), 50):
        batch = todo[n:n + 50]
        url = ("https://api.openalex.org/works?per-page=50&select=doi,authorships&filter=doi:"
               + "|".join(quote(it["doi"], safe="/.:") for it in batch) + (f"&api_key={key}" if key else ""))
        try:
            results = http(url).json().get("results") or []
        except Exception:
            continue  # the key may be in the URL: never print the error message
        by_doi = {str(r.get("doi") or "").lower().replace("https://doi.org/", ""): r.get("authorships") or [] for r in results}
        for it in batch:
            ships = by_doi.get(it["doi"].lower()) or []
            names = [" / ".join(dict.fromkeys(str(i.get("display_name") or "").strip() for i in (s.get("institutions") or [])[:3] if i.get("display_name")))
                     for s in ships]
            if len(ships) == len(it["authors"]):
                orgs = names
            else:  # the two lists differ in length: by name
                by_name = {_name_key(str((s.get("author") or {}).get("display_name") or "")): o for s, o in zip(ships, names)}
                orgs = [by_name.get(_name_key(a), "") for a in it["authors"]]
            if any(orgs):
                it["orgs"] = orgs
                got["with_orgs"] += 1
        time.sleep(0.3)
    return got


def _meta(text: str, name: str) -> str:
    m = re.search(rf'<meta[^>]+name="{re.escape(name)}"[^>]+content="([^"]*)"', text)
    return html.unescape(m.group(1)).strip() if m else ""


# A part of an author line that names where the author works ("中央财经大学会计学院").
ORG = re.compile(r"大学|学院|学校|研究院|研究所|研究中心|科学院|社科院|银行|交易所|委员会|管理局|公司|集团|中心|实验室|智库|基金|证券|保险|协会|学会|部$|局$|院$|所$|处$|司$")
# A part that is a degree or a title, never an institution ("管理学博士", "副教授", "博士研究生").
TITLE = re.compile(r"(博士|硕士|学士|教授|讲师|研究员|研究生|博士后|导师|经济师|会计师|工程师|分析师|主任|院长|所长|处长|行长|经理|作者)$")
ORG_BLOCK = re.compile(r"<STRONG>\s*(?:作者简介|通讯作者)\s*[:：]?(?:&nbsp;|\s)*</STRONG>(.*?)</(?:span|td)>", re.S | re.I)


def author_orgs(text: str, authors: List[str]) -> List[str]:
    """Each author's institution, in the authors' order ("" where the page gives none), read from
    the page's 作者简介 and 通讯作者 lines: "江轩宇,管理学博士,教授,中央财经大学会计学院,E-mail:…".
    Only the institution is kept: degrees, titles and e-mail addresses are not."""
    found: Dict[str, str] = {}
    for block in ORG_BLOCK.finditer(text):
        for line in re.split(r"<br\s*/?>", block.group(1)):
            parts = [p.strip() for p in re.split(r"[,，]", plain(line)) if p.strip()]
            if len(parts) < 2:
                continue
            name = re.sub(r"[(（][^)）]*[)）]|\s+", "", parts[0])
            rest = [p for p in parts[1:] if "@" not in p and not re.match(r"e-?mail", p, re.I)]
            # The part that reads as an institution; else the last part, when it is no degree or title
            # ("中共临沂市委政策研究室").
            org = next((p for p in rest if ORG.search(p)), "") or next((p for p in reversed(rest) if len(p) >= 4 and not TITLE.search(p)), "")
            if name and org and name not in found:
                found[name] = re.sub(r"\s+", "", org) if re.search(r"[\u4e00-\u9fff]", org) else org
    return [found.get(re.sub(r"\s+", "", a), "") for a in authors]


def magtech_issue_day(page: str) -> str:
    """The day an issue page stands for, from its heading "2023年, 第10期": the 25th of that month, when
    金融研究 comes out. Used for the issues whose articles carry no publication date."""
    m = re.search(r"(20\d\d)\s*年[,，\s]*第\s*(\d{1,2})\s*期", page)
    return f"{m.group(1)}-{int(m.group(2)):02d}-25" if m and 1 <= int(m.group(2)) <= 12 else ""


def magtech_article(text: str, url: str, src: str, issue_day: str = "") -> Optional[Dict[str, Any]]:
    title = _meta(text, "citation_title")
    # Some issues leave the publication date empty: then the date printed on the page (出版日期), then the
    # issue's own day, and only then the online date (2023 no. 10 went online in July 2024).
    printed = re.search(r"出版日期(?:&nbsp;|\s|:|：)*(20\d\d-\d\d-\d\d)", text)
    day = (_meta(text, "citation_publication_date") or _meta(text, "DC.Date") or (printed.group(1) if printed else "")
           or issue_day or _meta(text, "citation_online_date"))
    if not title or not re.match(r"20\d\d-\d\d-\d\d", day):
        return None
    authors = [a.strip() for a in re.split(r"[,，;；]", _meta(text, "citation_authors")) if a.strip()]
    abstract = ""
    for m in re.finditer(r'class="J_zhaiyao"[^>]*>(.*?)</td>', text, re.S):
        block = plain(m.group(1))
        if block.startswith("摘要"):
            abstract = block[2:].lstrip(" :：")
            break
    orgs = author_orgs(text, authors[:30])
    return {"id": f"url:{url}", "src": src, "title": plain(title, 400), "authors": authors[:30], "date": day[:10],
            "url": url, "doi": "", "abstract": abstract, **({"orgs": orgs} if any(orgs) else {})}


def fill_orgs(items: List[Dict[str, Any]], journals: List[Dict[str, Any]], http: Callable = _get, limit: int = 0) -> Dict[str, int]:
    """Institutions for papers collected before they were read (item["orgs"]): the article page is
    read again, once; a page that names none leaves an empty list, so it is not asked twice."""
    kinds = {j["id"]: j.get("kind") for j in journals}
    got = {"read": 0, "with_orgs": 0, "failed": 0}
    for it in items:
        if kinds.get(it["src"]) != "magtech" or "orgs" in it or not it.get("authors"):
            continue
        if limit and got["read"] >= limit:
            break
        try:
            orgs = author_orgs(_page(http, it["url"]), it["authors"])
        except Exception as exc:  # one page failing does not stop the rest; it is tried again next time
            got["failed"] += 1
            print(f"- failed: {it['title'][:40]}: {exc}", flush=True)
            continue
        it["orgs"] = orgs if any(orgs) else []
        got["read"] += 1
        got["with_orgs"] += bool(it["orgs"])
    return got


def fetch_magtech(journal: Dict[str, Any], since: date, http: Callable = _get, known: Optional[set] = None) -> List[Dict[str, Any]]:
    config = journal["config"]
    get = lambda u: _page(http, u)
    current = get(config["current"])
    # The current issue page links the issue before it (volumn_N); read the current page, then N, N-1, …
    numbers = [int(x) for x in re.findall(r"volumn/volumn_(\d+)\.shtml", current)]
    if not numbers:
        raise RuntimeError("no issue link on the current issue page")
    newest, out, known = max(numbers), [], set(known or ())  # a copy: the caller checks its own set
    # Issue numbers have gaps (volumn_139 does not exist): skip missing pages, stop after `cap` issues read.
    cap = _issue_cap(since)
    pages, read, older = [None] + list(range(newest, max(newest - 3 * cap, 0), -1)), 0, 0
    for n in pages:
        if read >= cap:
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
            try:
                record = magtech_article(get(url), url, journal["id"], magtech_issue_day(page))
            except requests.HTTPError as exc:
                if exc.response is None or exc.response.status_code != 404:
                    raise
                continue  # an issue page links a paper that was taken down (金融研究 2025 has one)
            if record:
                dates.append(record["date"])
                if record["date"] >= since.isoformat():
                    out.append(record)
        # Page numbers do not follow the issues exactly (金融研究 2023 no. 9 is volumn_110, nos. 10-12 are
        # 106, 107 and 104): one issue older than the window is not the end, three with nothing newer between are.
        if dates and max(dates) < since.isoformat():
            older += 1
            if older >= OLDER_ISSUES:
                break
        elif dates:
            older = 0
    return out


# --------------------------------------------------------------------------
# The newer Magtech template (世界经济) and the ajcass sites (中国工业经济)
# --------------------------------------------------------------------------

# Not papers: notices, calls for papers, the year's index.
NOT_PAPER_ZH = re.compile(r"启事|征稿|征文|稿约|总目录|总目次|目录$|审稿专家|审稿人|致谢|更正|声明$|投稿体例")


def people(text: str) -> List[str]:
    """Author names from one line; a two-character name printed as 靳 玮 is joined."""
    out = []
    for part in re.split(r"[,，;；、]", text or ""):
        name = re.sub(r"\s+", " ", part).strip()
        if re.fullmatch(r"[一-鿿·\s]+", name):
            name = name.replace(" ", "")
        if name:
            out.append(name)
    return out[:30]


def note_orgs(text: str, authors: List[str]) -> List[str]:
    """Each author's institution from the page's author notes, in the authors' order ("" where the
    notes give none): "杜青青：中央财经大学金融学院;谭小芬：北京航空航天大学经济管理学院 … 电子信箱：…".
    Only the institution is kept: addresses, postcodes and e-mail addresses are not."""
    m = re.search(r'"authorNotes_cn"\s*:\s*(\[.*?\])\s*[,}]', text, re.S)
    try:
        notes = json.loads(m.group(1)) if m else []
    except ValueError:
        notes = []
    found: Dict[str, str] = {}
    for note in notes:
        for part in re.split(r"[;；]", re.split(r"电子信箱|E-?mail", plain(note), flags=re.I)[0]):
            name, colon, rest = part.strip().lstrip("*＊ ").partition("：")
            name, org = re.sub(r"\s+", "", name), (rest.split() or [""])[0]
            if colon and name in authors and name not in found and ORG.search(org):
                found[name] = org
    return [found.get(a, "") for a in authors]


def _zh_marks(text: str) -> str:
    """The site prints Chinese abstracts with Latin commas, semicolons and colons: between Chinese
    characters they become the Chinese marks."""
    marks = {",": "，", ";": "；", ":": "："}
    return re.sub(r"(?<=[\u4e00-\u9fff”’）])([,;:])(?=[\u4e00-\u9fff“‘（])", lambda m: marks[m.group(1)], text)


def _magtech2_day(text: str) -> str:
    return (_meta(text, "dc.date") or _meta(text, "prism.publicationDate") or _meta(text, "citation_publication_date")).replace("/", "-")[:10]


def magtech2_article(text: str, url: str, src: str, issue_day: str = "") -> Optional[Dict[str, Any]]:
    """Some pages leave every date in the metadata empty: then the date the other papers of the
    issue carry (issue_day), then the day the page says the paper was first put online."""
    title = plain(_meta(text, "citation_title") or _meta(text, "dc.title"), 400)
    first_online = re.search(r'"shouCiFaBuRiQi"\s*:\s*"(20\d\d-\d\d-\d\d)"', text)
    day = _magtech2_day(text) or issue_day or (first_online.group(1) if first_online else "")
    authors = people(_meta(text, "authors") or _meta(text, "citation_authors"))
    if not title or not authors or NOT_PAPER_ZH.search(title) or not re.match(r"20\d\d-\d\d-\d\d", day):
        return None
    pdf = _meta(text, "citation_pdf_url")
    orgs = note_orgs(text, authors)
    return {"id": f"url:{url}", "src": src, "title": title, "authors": authors, "date": day[:10], "url": url, "doi": "",
            "abstract": _zh_marks(plain(_meta(text, "citation_abstract") or _meta(text, "dc.description"))),
            **({"pdf": pdf} if re.match(r"https?://", pdf) else {}), **({"orgs": orgs} if any(orgs) else {})}


def _months_back(since: date, today: date) -> List[tuple]:
    """(year, month) from this month back to the month before the window opens, newest first:
    a monthly issue goes online up to a month or so after the month it is numbered for."""
    out, year, month = [], today.year, today.month
    first = (since.year, since.month - 1) if since.month > 1 else (since.year - 1, 12)
    while (year, month) >= first and len(out) < _issue_cap(since, today):
        out.append((year, month))
        year, month = (year, month - 1) if month > 1 else (year - 1, 12)
    return out


def fetch_magtech2(journal: Dict[str, Any], since: date, http: Callable = _get, known: Optional[set] = None,
                   today: Optional[date] = None) -> List[Dict[str, Any]]:
    base = journal["config"]["base"]
    get = lambda u: _page(http, u)
    listed = get(f"{base}/CN/archive_by_years") + get(f"{base}/CN/current")
    issues = {(int(y), int(i)): int(v) for y, v, i in re.findall(r"/CN/Y(\d{4})/V(\d+)/I(\d+)", listed)}
    if not issues:
        raise RuntimeError("no issue link on the archive page")
    out, known = [], set(known or ())
    for year, number in _months_back(since, today or datetime.now(timezone.utc).date()):
        if (year, number) not in issues:
            continue  # not published yet, or a month without an issue
        path = f"/CN/Y{year}/V{issues[(year, number)]}/I{number}"
        links = sorted(set(re.findall(re.escape(path) + r"/\d+", get(base + path))), key=lambda p: int(p.rsplit("/", 1)[1]))
        pages = []
        for link in links:
            url = base + link
            if f"url:{url}" in known:
                continue
            known.add(f"url:{url}")
            pages.append((url, get(url)))
        days = [d for d in (_magtech2_day(text) for _, text in pages) if d]
        issue_day = max(set(days), key=days.count) if days else ""
        for url, text in pages:
            record = magtech2_article(text, url, journal["id"], issue_day)
            if record and record["date"] >= since.isoformat():
                out.append(record)
    return out


def _ajcass_row(text: str, label: str) -> str:
    m = re.search(r">\s*" + re.escape(label) + r"\s*</td>\s*<td[^>]*>(.*?)</td>", text, re.S)
    return plain(m.group(1)) if m else ""


def ajcass_article(text: str, url: str, src: str, base: str, year: int, number: int) -> Optional[Dict[str, Any]]:
    m = re.search(r'font-size:\s*16px;\s*font-weight:\s*bold;?"\s*>(.*?)</span>', text, re.S)
    title, authors = plain(m.group(1) if m else "", 400), people(_ajcass_row(text, "作者："))
    if not title or not authors or NOT_PAPER_ZH.search(title):
        return None
    full = re.search(r'<a\b[^>]*href="([^"]+\.pdf)"[^>]*>\s*<img\b[^>]*alt="查看全文"', text, re.S | re.I)
    pdf = urljoin(base + "/", full.group(1)) if full else ""
    # The file is named for the moment it was put online: …/20261215035615996WU_FILE_0.pdf.
    put = re.search(r"/(20\d\d)(\d\d)(\d\d)\d{6,}WU_FILE", pdf)
    day = f"{put.group(1)}-{put.group(2)}-{put.group(3)}" if put else f"{year}-{number:02d}-28"
    return {"id": f"url:{url}", "src": src, "title": title, "authors": authors, "date": day, "url": url, "doi": "",
            "abstract": _ajcass_row(text, "摘要："), **({"pdf": pdf} if pdf else {})}


def fetch_ajcass(journal: Dict[str, Any], since: date, http: Callable = _get, known: Optional[set] = None,
                 today: Optional[date] = None) -> List[Dict[str, Any]]:
    base = journal["config"]["base"]
    get = lambda u: _page(http, u)
    out, known, read = [], set(known or ()), 0
    for year, number in _months_back(since, today or datetime.now(timezone.utc).date()):
        ids: List[str] = []
        for found in re.findall(r"(?i)/Magazine/show/?\?id=(\d+)", get(f"{base}/Magazine/GetIssueContentList?Year={year}&Issue={number}")):
            if found not in ids:
                ids.append(found)
        read += bool(ids)
        for pid in ids:
            url = f"{base}/Magazine/Show?id={pid}"
            if f"url:{url}" in known:
                continue
            known.add(f"url:{url}")
            record = ajcass_article(get(url), url, journal["id"], base, year, number)
            if record and record["date"] >= since.isoformat():
                out.append(record)
    if not read:
        raise RuntimeError("no issue with papers in the window")
    return out


def _page(http: Callable, url: str, ua: str = BROWSER_UA) -> str:
    time.sleep(DELAY)
    r = http(url, ua)
    r.encoding = r.apparent_encoding or "utf-8"
    return r.text


def fetch_relay(journal: Dict[str, Any], since: date, http: Callable = _get) -> List[Dict[str, Any]]:
    """A journal whose own site does not answer from abroad and shows only its current issue (管理世界):
    the web server, which is inside China, reads the issue every week and keeps every paper it has seen
    in one JSON file (scripts/site/server_mwm_relay.py). That file is read here. The article page a
    record links is emptied when the next issue comes out, so the record also carries where the paper
    was printed (item["cite"]: year, issue, pages), and item["offline"] once the page is gone."""
    out = []
    for p in http(journal["config"]["url"], API_UA).json().get("papers") or []:
        title, day, url = plain(p.get("title") or "", 400), str(p.get("date") or ""), str(p.get("url") or "")
        if not title or not url or not re.match(r"20\d\d-\d\d-\d\d$", day) or day < since.isoformat() or NOT_PAPER_ZH.search(title):
            continue
        authors = [str(a).strip() for a in (p.get("authors") or []) if str(a).strip()][:30]
        record = {"id": f"url:{url}", "src": journal["id"], "title": title, "authors": authors, "date": day,
                  "url": url, "doi": "", "abstract": plain(p.get("abstract") or "", 6000)}
        orgs = [str(o).strip() for o in (p.get("orgs") or [])][:len(authors)]
        if any(orgs):
            record["orgs"] = orgs + [""] * (len(authors) - len(orgs))
        if p.get("year") and p.get("issue"):
            record["cite"] = {"year": int(p["year"]), "issue": int(p["issue"]), "pages": str(p.get("pages") or "")}
        if p.get("title_en"):
            record["title_en_journal"] = plain(p["title_en"], 400)  # the journal's own English title
        if p.get("live") is False:
            record["offline"] = True
        out.append(record)
    return out


# --------------------------------------------------------------------------
# 管理科学学报 (jmsc.tju.edu.cn) and 经济学（季刊） (北京大学期刊网, ccj.pku.edu.cn)
# --------------------------------------------------------------------------

def chinese_marks(text: str) -> str:
    """Both sites print Chinese text with Latin marks: one that a Chinese character follows, or that
    closes a Chinese sentence, becomes the Chinese mark. Marks inside numbers and English words stay."""
    marks = {",": "，", ";": "；", ":": "：", "?": "？", "!": "！", ".": "。"}
    zh, opening = "\u4e00-\u9fff", "“‘（《"
    text = re.sub(rf"([,;:?!.])(?=[{zh}{opening}])", lambda m: marks[m.group(1)], text)
    return re.sub(rf"(?<=[{zh}”’）》%])([,;:?!.])(?=\s|$|[\dA-Za-z])", lambda m: marks[m.group(1)], text)


def joined_thousands(text: str) -> str:
    """This journal writes a gap between groups of three digits ("90 816"): one number, written without it."""
    return re.sub(r"(?<![\d.])(?<!\d )[1-9]\d{0,2}(?: \d{3})+(?! ?\d)", lambda m: m.group(0).replace(" ", ""), text)


def jmsc_article(text: str, url: str, src: str, year: int, number: int) -> Optional[Dict[str, Any]]:
    """The page says when the paper went online, which is after its issue: that is the date, unless it lies
    more than four months from the issue (whole back issues were put online at once); then the issue's month."""
    title = chinese_marks(plain(_meta(text, "DC.Title"), 400))
    authors = people(_meta(text, "DC.Contributor"))
    if not title or not authors or NOT_PAPER_ZH.search(title):
        return None
    value = lambda key: plain(m.group(1), 6000) if (m := re.search(rf'id="{key}"[^>]*>(.*?)</(?:p|div)>', text, re.S)) else ""
    day, months = _meta(text, "DC.Date")[:10], -1
    if re.match(r"20\d\d-\d\d-\d\d$", day):
        months = (int(day[:4]) - year) * 12 + int(day[5:7]) - number
    first, last = _meta(text, "citation_firstpage"), _meta(text, "citation_lastpage")
    pdf = _meta(text, "citation_pdf_url")  # the newest issue has the address before it has the file
    title_en, abstract_en = value("EnTitleValue"), value("EnAbstractValue")
    return {"id": f"url:{url}", "src": src, "title": title, "authors": authors, "url": url, "doi": "",
            **({"date": day} if 0 <= months <= 4 else {"date": f"{year}-{number:02d}-28", "month_only": True}),
            "abstract": joined_thousands(chinese_marks(value("CnAbstractValue"))),
            "cite": {"year": year, "issue": number, "pages": f"{first}-{last}" if first and last else first},
            **({"pdf": pdf} if re.match(r"https?://", pdf) else {}),
            **({"title_en_journal": title_en[:400]} if title_en else {}), **({"abstract_en": joined_thousands(abstract_en)} if len(abstract_en) > 200 else {})}


def fetch_jmsc(journal: Dict[str, Any], since: date, http: Callable = _get, known: Optional[set] = None,
               today: Optional[date] = None) -> List[Dict[str, Any]]:
    base = journal["config"]["base"]
    get = lambda u: _page(http, u, API_UA)
    issues = {(int(y), int(n)) for y, n in re.findall(r"/article/issue/(\d{4})_(\d{1,2})\b", get(f"{base}/jmsc/issue/browser"))}
    if not issues:
        raise RuntimeError("no issue link on the archive page")
    out, known = [], set(known or ())
    for year, number in _months_back(since, today or datetime.now(timezone.utc).date()):
        if (year, number) not in issues or (year, number) < (since.year, since.month):
            continue
        for pid in dict.fromkeys(re.findall(r"article/abstract/(\d+)", get(f"{base}/jmsc/article/issue/{year}_{number}"))):
            url = f"{base}/jmsc/article/abstract/{pid}"
            if f"url:{url}" in known:
                continue
            known.add(f"url:{url}")
            record = jmsc_article(get(url), url, journal["id"], year, number)
            if record:
                out.append(record)
    return out


def ccj_article(text: str, row: Dict[str, Any], url: str, src: str, year: int, number: int) -> Optional[Dict[str, Any]]:
    """`row` is the paper in the site's list of the issue; its page adds the institutions and the abstracts.
    The journal has six issues a year and the site gives no day: no. 1 is January, no. 6 November."""
    title = chinese_marks(plain(row.get("title"), 400))
    authors = people(str(row.get("author") or ""))
    if not authors or NOT_PAPER_ZH.search(title) or not re.search(r"[\u4e00-\u9fff]", title):
        return None
    units = {n: plain(name) for n, name in re.findall(r'<a name="authorNo_(\d+)".*?</a>\s*<span[^>]*>(.*?)</span>', text, re.S)}
    where: Dict[str, str] = {}
    listed = re.search(r'id="partAuthor_Ul"(.*?)</ul>', text, re.S)
    for item in re.findall(r"<li\b(.*?)</li>", listed.group(1) if listed else "", re.S):
        name, number_of = re.search(r"<span[^>]*>(.*?)</span>", item, re.S), re.search(r"#authorNo_(\d+)", item)
        if name and number_of:
            where[re.sub(r"\s+", "", plain(name.group(1)))] = re.split(r"[;；]", units.get(number_of.group(1), ""))[0].strip()
    orgs = [where.get(re.sub(r"\s+", "", a), "") for a in authors]
    abstract, abstract_en = "", ""
    for part in re.findall(r'<h3 class="cas_nav_daohang" id="[01]">.*?class="main_content_center_left_zhengwen"[^>]*>(.*?)</div>', text, re.S):
        part = plain(part, 6000)
        if part.startswith(("＜正＞", "<正>")):
            continue  # a paper without an abstract: the site shows the opening of its text there
        if len(re.findall(r"[\u4e00-\u9fff]", part)) > 30:
            abstract = abstract or chinese_marks(part)
        elif len(part) > 200:
            abstract_en = abstract_en or part
    return {"id": f"url:{url}", "src": src, "title": title, "authors": authors, "date": f"{year}-{number * 2 - 1:02d}-28", "month_only": True,
            "url": url, "doi": "", "abstract": abstract, "cite": {"year": year, "issue": number, "pages": str(row.get("pageStr") or "")},
            **({"orgs": orgs} if any(orgs) else {}), **({"title_en_journal": plain(row["titleEn"], 400)} if row.get("titleEn") else {}),
            **({"abstract_en": abstract_en} if abstract_en else {})}


def fetch_ccj(journal: Dict[str, Any], since: date, http: Callable = _get, known: Optional[set] = None,
              today: Optional[date] = None) -> List[Dict[str, Any]]:
    base, jid = journal["config"]["base"], journal["config"]["jid"]
    get = lambda u: _page(http, u, API_UA)
    issues, year = {}, 0
    for y, number, vid in re.findall(r"<b>\s*(20\d\d)\s*</b>|issueNo=(\d+)&(?:amp;)?viid=(\d+)", get(f"{base}/journal/HistoryBrowsing?jid={jid}")):
        if y:
            year = int(y)
        elif year and 1 <= int(number) <= 6:
            issues.setdefault((year, int(number)), (number, vid))
    if not issues:
        raise RuntimeError("no issue link on the archive page")
    out, known = [], set(known or ())
    for (year, number), (printed, vid) in sorted(issues.items(), reverse=True):
        if (year, number * 2 - 1) < (since.year, since.month):
            continue
        time.sleep(DELAY)
        listed = http(f"{base}/Journal/GetJournalArticle?page=1&limit=60&JournalId={jid}&volumeNo=&issueNo={printed}&viid={vid}", API_UA).json()
        for row in (listed.get("data") or {}).get("data") or []:
            url = f"{base}/article/info?aid={row.get('articleId')}"
            if not row.get("articleId") or not row.get("author") or f"url:{url}" in known:
                continue
            known.add(f"url:{url}")
            record = ccj_article(get(url), row, url, journal["id"], year, number)
            if record:
                out.append(record)
    return out


FETCHERS: Dict[str, Callable] = {"crossref": fetch_crossref, "magtech": fetch_magtech, "magtech2": fetch_magtech2,
                                 "ajcass": fetch_ajcass, "relay": fetch_relay,
                                 "jmsc": fetch_jmsc, "ccj": fetch_ccj, "stored": lambda *a, **k: []}
# These read the journal's own site page by page: the papers already stored are not read again.
PAGE_BY_PAGE = ("magtech", "magtech2", "ajcass", "jmsc", "ccj")


def collect_journal(journal: Dict[str, Any], store: Dict[str, Any], since: date, http: Callable = _get) -> Dict[str, Any]:
    known = {it["id"] for it in store["items"]}
    log = {"journal": journal["id"], "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "new": 0}
    try:
        if journal["kind"] in PAGE_BY_PAGE:
            found = FETCHERS[journal["kind"]](journal, since, http, known)
        else:
            found = FETCHERS[journal["kind"]](journal, since, http)
    except Exception as exc:  # one journal failing must not stop the others
        log["error"] = f"{type(exc).__name__}: {exc}"[:300]
        return log
    log["found"] = len(found)
    # A stored paper stays stored when it falls out of the window (or Crossref stops returning it):
    # the window only says how far back to look for new papers, it never removes any (12-25).
    by_id = {it["id"]: it for it in store["items"]}
    # An issue the journal's site did not list was filled in from elsewhere (item["via"]): the same paper is not taken twice.
    filled = {re.sub(r"\W", "", it["title"]) for it in store["items"] if it["src"] == journal["id"] and it.get("via")}
    for record in found:
        if re.sub(r"\W", "", record["title"]) in filled:
            continue
        if record["id"] in known:
            old = by_id.get(record["id"])
            if old and old.get("date") != record["date"]:
                old["date"] = record["date"]  # the date rule changed, or the publisher fixed the date
            if old and bool(old.get("offline")) != bool(record.get("offline")):
                old.pop("offline", None)  # the journal took the article page down (or put it back)
                if record.get("offline"):
                    old["offline"] = True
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
    parser.add_argument("--orgs", action="store_true", help="only read the authors' institutions of papers that have none yet")
    parser.add_argument("--limit", type=int, default=0)
    args = parser.parse_args(argv)
    journals = load_sources()
    if args.only:
        journals = [j for j in journals if j["id"] in set(args.only.split(","))]
    if args.orgs:
        store = load_store()
        got = fill_orgs(store["items"], journals, limit=args.limit)
        ids = {j["id"] for j in journals}
        abroad = openalex_orgs([it for it in store["items"] if it["src"] in ids])
        save_store(store)
        print(f"作者单位：国内刊读了 {got['read']} 篇，其中 {got['with_orgs']} 篇有单位，失败 {got['failed']} 篇；"
              f"海外刊问了 OpenAlex {abroad['asked']} 篇，其中 {abroad['with_orgs']} 篇有单位")
        return 0
    since = datetime.now(timezone.utc).date() - timedelta(days=args.days)
    store = load_store()
    logs = [collect_journal(j, store, window_start(j, since)) for j in journals]
    filled = openalex_abstracts([it for it in store["items"] if "keep" not in it])
    listed = {j["id"] for j in load_sources()}
    openalex_orgs([it for it in store["items"] if it["src"] in listed])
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
