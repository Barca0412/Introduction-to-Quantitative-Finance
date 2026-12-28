#!/usr/bin/env python3
"""Keep a copy of the data, code and appendix files Chinese journals publish with their papers.

Runs on the web server, which is inside China (two of the journal sites do not answer from abroad):

    python3 server_journal_sync.py scan      [--only sj,cie,erj,jryj,kjyj] [--issues N] [--rescan] [--dry-run]
    python3 server_journal_sync.py download  [--only sj,cie,erj,jryj,kjyj] [--limit N] [--dry-run]
    python3 server_journal_sync.py status

scan      reads each journal's issue pages and article pages and writes WORKDIR/catalog.json:
          every paper with its title, authors, issue, pages, official page and the files the
          journal attaches to it. The catalog also keeps the abstract; it stays in WORKDIR, which
          the web server does not serve.
download  fetches the attached files the store does not have yet, one at a time, newest issue
          first, and writes STORE/index.json (what was fetched, its size and SHA-256, where it
          came from). Only attachments are fetched, never the papers themselves.

Journals:
  sj   世界经济        every issue from 2023 no. 10, the first with replication packages
  cie  中国工业经济    every issue its site lists (2024 on)
  erj  经济研究        every issue from 2025 no. 1, the first with 扩展资料
  jryj 金融研究        every issue from 2025 no. 1: appendix PDFs (补充材料) appear during that year. The
                       papers themselves are not fetched here (its site limits full texts per day)
  kjyj 会计研究        every issue from 2024 no. 8, the first with 附件下载. Its issue page cuts long
                       titles short; the name of the attached file has the whole title

The site is polite to the journals: one request at a time, PAGE_DELAY seconds between pages,
FILE_DELAY between files, downloads no faster than RATE_MB megabytes a second. There is no cap on
file size or on the total; the one limit protects the web site, which shares the disk: when less
than MIN_FREE_GB would be left, download stops and says so (exit code 3). A site that answers with
a page instead of a file is refusing: that journal is left alone for the rest of the run.

Settings (environment variables):
  JOURNAL_WORKDIR   default ~/iqf-library-sync/journals
  JOURNAL_STORE     default WORKDIR/files; on the server /var/www/quant/files/journals, which the
                    web site serves and the daily library sync leaves alone
Needs Python 3.8+ and requests. Downloaded archives are never unpacked: a zip or rar is only listed.
"""

from __future__ import annotations

import argparse
import ast
import fcntl
import hashlib
import html
import json
import os
import re
import shutil
import subprocess
import sys
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple
from urllib.parse import unquote

WORKDIR = Path(os.environ.get("JOURNAL_WORKDIR", str(Path.home() / "iqf-library-sync" / "journals")))
STORE = Path(os.environ.get("JOURNAL_STORE", str(WORKDIR / "files")))
CATALOG = WORKDIR / "catalog.json"
INDEX_NAME = "index.json"

UA = "FinPaperRadar-journals/0.1 (+https://quant.hfthnu.com)"
PAGE_DELAY = 2.0
FILE_DELAY = 5.0
RATE_MB = 4.0
MIN_FREE_GB = 5.0
CHUNK = 256 * 1024
CHECK_EVERY = 16 * 1024 ** 2
NEWEST_ISSUES = 0  # scan --issues N: only the N newest issues of each journal (0: all)

SJ = "https://sjjj.magtech.com.cn"
SJ_FIRST = (2023, 10)
CIE = "http://ciejournal.ajcass.com"
CIE_FIRST_YEAR = 2024
ERJ_API = "https://api.ajcass.com/api"
ERJ_SITE = "https://erj.ajcass.com"
ERJ_ID = 201803050001
ERJ_FIRST = (2025, 1)

JRYJ = "http://www.jryj.org.cn"
JRYJ_FIRST = (2025, 1)
ASC = "https://www.asc.net.cn"
KJYJ_FIRST = (2024, 8)

NAMES = {"sj": "世界经济", "cie": "中国工业经济", "erj": "经济研究", "jryj": "金融研究", "kjyj": "会计研究"}
# How many answers in a row that are a web page, not a file, end a journal's downloads.
PAGES_IN_A_ROW = {"jryj": 1}


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def log(*parts: Any) -> None:
    print(datetime.now().strftime("%m-%d %H:%M:%S"), *parts, flush=True)


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

def _session():
    import requests

    s = requests.Session()
    s.headers["User-Agent"] = UA
    return s


class Http:
    """One request at a time, PAGE_DELAY apart, three tries."""

    def __init__(self, delay: float = PAGE_DELAY):
        self.session = _session()
        self.delay = delay

    def _send(self, method: str, url: str, **kw):
        last: Optional[Exception] = None
        for attempt in range(3):
            time.sleep(self.delay * (1 + 2 * attempt))
            try:
                r = self.session.request(method, url, timeout=(20, 60), **kw)
                if r.status_code >= 500:
                    raise IOError(f"HTTP {r.status_code}")
                return r
            except Exception as exc:  # noqa: BLE001 - network errors of any kind are retried
                last = exc
        raise IOError(f"{url}: {last}")

    def text(self, url: str) -> str:
        r = self._send("GET", url)
        if r.status_code != 200:
            raise IOError(f"{url}: HTTP {r.status_code}")
        r.encoding = "utf-8" if "utf-8" in (r.headers.get("content-type") or "").lower() else (r.apparent_encoding or "utf-8")
        return r.text

    def json(self, url: str, body: Optional[dict] = None) -> Any:
        r = self._send("POST", url, json=body) if body is not None else self._send("GET", url)
        if r.status_code != 200:
            raise IOError(f"{url}: HTTP {r.status_code}")
        return r.json()


# --------------------------------------------------------------------------
# Small parsing helpers
# --------------------------------------------------------------------------

def plain(fragment: str) -> str:
    text = re.sub(r"<[^>]+>", " ", fragment or "")
    for _ in range(3):  # some sites escape twice (&amp;#x0201c;)
        again = html.unescape(text)
        if again == text:
            break
        text = again
    return re.sub(r"\s+", " ", text).strip()


def metas(page: str, name: str) -> List[str]:
    out = []
    for tag in re.findall(r"<meta\b[^>]*>", page, re.I):
        n = re.search(r'\bname="([^"]*)"', tag, re.I)
        c = re.search(r'\bcontent="([^"]*)"', tag, re.I | re.S)
        if n and c and n.group(1).lower() == name.lower():
            out.append(plain(c.group(1)))
    return out


def meta(page: str, *names: str) -> str:
    for name in names:
        for value in metas(page, name):
            if value:
                return value
    return ""


def people(text: str) -> List[str]:
    """Author names: split on commas and semicolons; a two-character name printed as 靳 玮 is joined."""
    out = []
    for part in re.split(r"[,，;；、]", text or ""):
        name = re.sub(r"\s+", " ", part).strip()
        if re.fullmatch(r"[一-鿿·\s]+", name):
            name = name.replace(" ", "")
        if name:
            out.append(name)
    return out


def ext_of(url: str) -> str:
    m = re.search(r"\.([A-Za-z0-9]{1,5})(?:$|[?#])", url)
    return m.group(1).lower() if m else "bin"


# --------------------------------------------------------------------------
# 世界经济 (Magtech, new template)
# --------------------------------------------------------------------------

def sj_issue_list(archive: str, current: str) -> List[Tuple[int, int, int]]:
    found = {(int(y), int(v), int(i)) for y, v, i in re.findall(r"/CN/Y(\d{4})/V(\d+)/I(\d+)", archive + current)}
    return sorted((x for x in found if (x[0], x[2]) >= SJ_FIRST), reverse=True)


def sj_article(page: str, url: str) -> Dict[str, Any]:
    pdf = re.search(r"/CN/PDF/(\d+)", meta(page, "citation_pdf_url"))
    first, last = meta(page, "dc.citation.spage", "citation_firstpage"), meta(page, "dc.citation.epage", "citation_lastpage")
    return {
        "title": meta(page, "citation_title", "dc.title"),
        "authors": people(meta(page, "authors", "citation_authors")),
        "date": meta(page, "dc.date", "citation_publication_date", "citation_date").replace("/", "-")[:10],
        "pages": f"{first}-{last}" if first and last else first,
        "abstract": meta(page, "citation_abstract", "dc.description"),
        "keywords": [k for k in metas(page, "dc.subject") or metas(page, "citation_keywords") if k],
        "url": url,
        "article_id": pdf.group(1) if pdf else "",
    }


def sj_files(fragment: str) -> List[Dict[str, str]]:
    out = []
    for href, label in re.findall(r'<a\b[^>]*href="([^"]*/fileup/[^"]+)"[^>]*>(.*?)</a>', fragment, re.S):
        url = href if href.startswith("http") else SJ + href
        name = plain(label)
        kind = "replication" if "复现" in name else "appendix" if "附录" in name else "supplement"
        out.append({"url": url, "label": name, "kind": kind, "ext": ext_of(url)})
    return out


def scan_sj(http: Http, catalog: Dict[str, Any], rescan: bool, dry: bool) -> None:
    issues = sj_issue_list(http.text(f"{SJ}/CN/archive_by_years"), http.text(f"{SJ}/CN/current"))
    issues = issues[:NEWEST_ISSUES] if NEWEST_ISSUES else issues
    log(f"世界经济: {len(issues)} 期（{issues[-1][0]} 年第 {issues[-1][2]} 期 至 {issues[0][0]} 年第 {issues[0][2]} 期）")
    for n, (year, volume, issue) in enumerate(issues):
        if skip_issue(catalog, "sj", year, issue, n, rescan):
            continue
        base = f"/CN/Y{year}/V{volume}/I{issue}"
        paths = sorted(set(re.findall(re.escape(base) + r"/\d+", http.text(SJ + base))), key=lambda p: int(p.rsplit("/", 1)[1]))
        if dry:
            log(f"  {year} 年第 {issue} 期: {len(paths)} 篇（空跑，不读文章页）")
            continue
        papers = []
        for path in paths:
            record = sj_article(http.text(SJ + path), SJ + path)
            record["files"] = sj_files(http.text(f"{SJ}/CN/article/showArticleSuppls.do?articleId={record['article_id']}")) if record["article_id"] else []
            papers.append((path.rsplit("/", 1)[1], record))
        store_issue(catalog, "sj", year, issue, papers)


# --------------------------------------------------------------------------
# 中国工业经济 (server-rendered pages)
# --------------------------------------------------------------------------

def cie_ids(page: str) -> List[str]:
    seen: List[str] = []
    for found in re.findall(r"(?i)/Magazine/show/?\?id=(\d+)", page):
        if found not in seen:
            seen.append(found)
    return seen


def cie_row(page: str, label: str) -> str:
    m = re.search(r">\s*" + re.escape(label) + r"\s*</td>\s*<td[^>]*>(.*?)</td>", page, re.S)
    return plain(m.group(1)) if m else ""


def cie_article(page: str, url: str) -> Dict[str, Any]:
    title = re.search(r'font-size:\s*16px;\s*font-weight:\s*bold;?"\s*>(.*?)</span>', page, re.S)
    where = re.match(r"(\d{4})\.(\d+):(.*)", cie_row(page, "年.期:页码"))
    files = []
    for href in re.findall(r'<a\b[^>]*href="([^"]+)"[^>]*>\s*<img\b[^>]*alt="查看附件"', page, re.S):
        full = href if href.startswith("http") else CIE + href
        files.append({"url": full, "label": "附件", "kind": "attachment", "ext": ext_of(full)})
    return {
        "title": plain(title.group(1)) if title else "",
        "authors": people(cie_row(page, "作者：")),
        "date": "",
        "pages": where.group(3).strip() if where else "",
        "abstract": cie_row(page, "摘要："),
        "keywords": [k.strip() for k in re.split(r"[;；]", cie_row(page, "关键词：")) if k.strip()],
        "url": url,
        "files": files,
    }


def scan_cie(http: Http, catalog: Dict[str, Any], rescan: bool, dry: bool) -> None:
    this_year = datetime.now().year
    issues = [(y, i) for y in range(this_year, CIE_FIRST_YEAR - 1, -1) for i in range(12, 0, -1)]
    newest = 0
    for year, issue in issues:
        if NEWEST_ISSUES and newest >= NEWEST_ISSUES:
            break
        if skip_issue(catalog, "cie", year, issue, newest, rescan):
            newest += 1
            continue
        ids = cie_ids(http.text(f"{CIE}/Magazine/GetIssueContentList?Year={year}&Issue={issue}"))
        if not ids:
            continue  # not published yet
        newest += 1
        if dry:
            log(f"  {year} 年第 {issue} 期: {len(ids)} 篇（空跑，不读文章页）")
            continue
        papers = []
        for pid in ids:
            url = f"{CIE}/Magazine/Show?id={pid}"
            papers.append((pid, cie_article(http.text(url), url)))
        store_issue(catalog, "cie", year, issue, papers)


# --------------------------------------------------------------------------
# 经济研究 (JSON API behind the site)
# --------------------------------------------------------------------------

def erj_issue_list(tree: Any) -> List[Tuple[int, int]]:
    out = []
    for row in (tree or {}).get("data") or []:
        issues = row.get("issueLists") or []
        if isinstance(issues, str):
            issues = ast.literal_eval(issues)
        for item in issues:
            pair = (int(row["year"]), int(item["issue"]))
            if pair >= ERJ_FIRST:
                out.append(pair)
    return sorted(set(out), reverse=True)


def erj_paper(row: Dict[str, Any], year: int, issue: int) -> Tuple[str, Dict[str, Any]]:
    def clean(value: Any) -> str:
        return "" if value in (None, "None") else plain(str(value)).replace("\xa0", " ").strip()

    extra = clean(row.get("filePath2"))
    files = []
    if extra:
        full = extra if extra.startswith("http") else ERJ_SITE + extra
        files.append({"url": full, "label": "扩展资料", "kind": "supplement", "ext": ext_of(full)})
    pages = clean(row.get("yearVolumeIssue")).partition(":")[2]
    return str(row["id"]), {
        "title": clean(row.get("title")),
        "title_en": re.sub(r"[\ue000-\uf8ff]", "", clean(row.get("enTitle"))),
        "authors": people(clean(row.get("authors"))),
        "date": "",
        "pages": "" if pages.endswith("-0") else pages,
        "abstract": clean(row.get("abstract")),
        "keywords": [],
        "url": f"{ERJ_SITE}/#/issue?id={row['id']}&year={year}&issue={issue}",
        "files": files,
    }


def scan_erj(http: Http, catalog: Dict[str, Any], rescan: bool, dry: bool) -> None:
    issues = erj_issue_list(http.json(f"{ERJ_API}/SiteWebApi/GetYearVolumeTree?JournalID={ERJ_ID}"))
    issues = issues[:NEWEST_ISSUES] if NEWEST_ISSUES else issues
    log(f"经济研究: {len(issues)} 期")
    for n, (year, issue) in enumerate(issues):
        if skip_issue(catalog, "erj", year, issue, n, rescan):
            continue
        answer = http.json(f"{ERJ_API}/JournalInfoApi/GetIssueinfoList",
                           {"JournalID": ERJ_ID, "curr": 1, "limit": 100, "year": year, "issue": issue})
        rows = answer.get("data") or []
        if dry:
            log(f"  {year} 年第 {issue} 期: {len(rows)} 篇，其中有扩展资料 {sum(1 for r in rows if r.get('filePath2') not in (None, '', 'None'))} 篇")
            continue
        store_issue(catalog, "erj", year, issue, [erj_paper(r, year, issue) for r in rows])


# --------------------------------------------------------------------------
# 金融研究 (Magtech, old template): the 补充材料 tab of each article page
# --------------------------------------------------------------------------

def jryj_issue(page: str) -> Optional[Tuple[int, int]]:
    m = re.search(r"(20\d\d)\s*年\s*[,，]?\s*第\s*(\d+)\s*期", plain(page))
    return (int(m.group(1)), int(m.group(2))) if m else None


def jryj_files(page: str) -> List[Dict[str, str]]:
    start = page.find('id="MaterialTab"')
    if start < 0:
        return []
    out = []
    for row in re.findall(r"<tr\b.*?</tr>", page[start:page.find('id="RelatedCitationTab"', start)], re.S | re.I):
        m = re.search(r'href="[^"]*?(/fileup/[^"]+)"', row, re.I)
        if not m:
            continue
        cells = [plain(c) for c in re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.S | re.I)]
        label = cells[1] if len(cells) > 1 else ""
        out.append({"url": JRYJ + m.group(1), "label": label, "kind": "digest" if "精粹" in label else "appendix", "ext": ext_of(m.group(1))})
    return out


def jryj_article(page: str, url: str) -> Dict[str, Any]:
    first, last = meta(page, "citation_firstpage"), meta(page, "citation_lastpage")
    return {
        "title": meta(page, "citation_title"),
        "authors": people(meta(page, "citation_authors")),
        "date": meta(page, "citation_publication_date", "DC.Date")[:10],
        "pages": f"{first}-{last}" if first and last else first,
        "abstract": "",
        "keywords": [],
        "url": url,
        "files": jryj_files(page),
    }


def scan_jryj(http: Http, catalog: Dict[str, Any], rescan: bool, dry: bool) -> None:
    page = http.text(f"{JRYJ}/CN/1002-7246/current.shtml")
    before = [int(x) for x in re.findall(r"volumn/volumn_(\d+)\.shtml", page)]
    if not before:
        raise RuntimeError("no issue link on the current issue page")
    # The numbers in the addresses have gaps and do not follow the issues exactly: three issues
    # older than the first one wanted end the walk.
    number, position, older = max(before), 0, 0
    while older < 3 and number > 0 and not (NEWEST_ISSUES and position >= NEWEST_ISSUES):
        issue = jryj_issue(page) if page else None
        if issue and issue < JRYJ_FIRST:
            older += 1
        elif issue:
            older = 0
            paths = sorted(set(re.findall(r"/CN/abstract/abstract\d+\.shtml", page)))
            if dry:
                log(f"  {issue[0]} 年第 {issue[1]} 期: {len(paths)} 篇（空跑，不读文章页）")
            elif paths and not skip_issue(catalog, "jryj", *issue, position, rescan):
                papers = []
                for path in paths:
                    try:
                        papers.append((re.search(r"abstract(\d+)\.", path).group(1), jryj_article(http.text(JRYJ + path), JRYJ + path)))
                    except IOError as exc:  # an issue page can link a paper that was taken down
                        log(f"  {path}: {exc}")
                if papers:  # 2025 no. 4 has a second issue page whose papers are all gone
                    store_issue(catalog, "jryj", *issue, papers)
            position += 1
        try:
            page = http.text(f"{JRYJ}/CN/volumn/volumn_{number}.shtml")
        except IOError:
            page = ""
        number -= 1


# --------------------------------------------------------------------------
# 会计研究 (中国会计学会): the list of an issue, one 附件下载 link a paper
# --------------------------------------------------------------------------

def kjyj_papers(page: str, year: int, issue: int) -> List[Tuple[str, Dict[str, Any]]]:
    url = f"{ASC}/AccountingResearch/NewestArticleListCS.aspx?year={year}&issue={issue}"
    out = []
    for block in page.split('<div class="yjqk-01-cemter-left">')[1:]:
        m = re.search(r"BrowseDetail\.aspx\?k=([0-9A-Fa-f-]{30,})[^>]*>(.*?)</a>", block, re.S)
        if not m:
            continue
        title, names = plain(m.group(2)), re.search(r'<div class="yjqk-01-cemter-center">(.*?)</div>', block, re.S)
        authors = plain(names.group(1)) if names else ""
        record = {
            "title": title.rstrip(".…").strip(),
            "authors": people(authors.rstrip(".…").rstrip("，, ")),
            "date": "", "pages": "", "abstract": "", "keywords": [], "url": url,
            "files": [{"url": f"{ASC}/file/download?fileID={f}", "label": "", "kind": "attachment", "ext": ""}
                      for f in dict.fromkeys(re.findall(r"downLoadFile\('([0-9A-Fa-f-]{30,})'\)", block))],
        }
        if title.endswith(("...", "…")) or authors.endswith(("...", "…")):
            record["cut"] = True  # the page shows only the beginning of the title or of the names
        out.append((m.group(1), record))
    return out


def scan_kjyj(http: Http, catalog: Dict[str, Any], rescan: bool, dry: bool) -> None:
    today, position = datetime.now(timezone.utc), 0
    year, issue = today.year, today.month
    while (year, issue) >= KJYJ_FIRST and not (NEWEST_ISSUES and position >= NEWEST_ISSUES):
        if not skip_issue(catalog, "kjyj", year, issue, position, rescan):
            papers = kjyj_papers(http.text(f"{ASC}/AccountingResearch/NewestArticleListCS.aspx?year={year}&issue={issue}"), year, issue)
            if papers and dry:
                log(f"  {year} 年第 {issue} 期: {len(papers)} 篇，有附件 {sum(1 for _, r in papers if r['files'])} 篇")
            elif papers:
                store_issue(catalog, "kjyj", year, issue, papers)
            position += bool(papers)  # an issue that is not out yet lists nothing
        else:
            position += 1
        year, issue = (year, issue - 1) if issue > 1 else (year - 1, 12)


# --------------------------------------------------------------------------
# Catalog
# --------------------------------------------------------------------------

def load_json(path: Path, default: Any) -> Any:
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return default


def save_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.part")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def issue_key(journal: str, year: int, issue: int) -> str:
    return f"{journal}:{year}-{issue:02d}"


def skip_issue(catalog: Dict[str, Any], journal: str, year: int, issue: int, position: int, rescan: bool) -> bool:
    """An issue read before is not read again, except the two newest: files are added for a while."""
    seen = catalog["issues"].get(issue_key(journal, year, issue)) or {}
    return not rescan and position >= 2 and bool(seen.get("papers"))


def store_issue(catalog: Dict[str, Any], journal: str, year: int, issue: int, papers: Iterable[Tuple[str, Dict[str, Any]]]) -> None:
    papers = list(papers)
    key = issue_key(journal, year, issue)
    for local, record in papers:
        record.update({"journal": journal, "year": year, "issue": issue, "key": str(local)})
        catalog["papers"][f"{key}:{local}"] = record
    with_files = sum(1 for _, r in papers if r["files"])
    catalog["issues"][key] = {"scanned": now(), "papers": len(papers), "with_files": with_files}
    save_json(CATALOG, catalog)
    log(f"  {NAMES[journal]} {year} 年第 {issue} 期: {len(papers)} 篇，有附件 {with_files} 篇")


SCANNERS: Dict[str, Callable[[Http, Dict[str, Any], bool, bool], None]] = {"sj": scan_sj, "cie": scan_cie, "erj": scan_erj,
                                                                                   "jryj": scan_jryj, "kjyj": scan_kjyj}


# --------------------------------------------------------------------------
# Download
# --------------------------------------------------------------------------

def target_path(record: Dict[str, Any], item: Dict[str, str], taken: set) -> str:
    stem = f"{record['journal']}/{record['year']}-{record['issue']:02d}/{record['key']}-{item['kind']}"
    rel, n = f"{stem}.{item['ext']}", 1
    while rel in taken:
        n += 1
        rel = f"{stem}-{n}.{item['ext']}"
    return rel


def free_gb(path: Path) -> float:
    probe = path
    while not probe.exists():
        probe = probe.parent
    return shutil.disk_usage(probe).free / 1024 ** 3


def fetch_file(session, url: str, dest: Path) -> Dict[str, Any]:
    """Stream url to dest (through a .part file), no faster than RATE_MB. Returns size and SHA-256."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(f".{dest.name}.part")
    digest, size, started, low = hashlib.sha256(), 0, time.monotonic(), False
    with session.get(url, stream=True, timeout=(20, 120)) as r:
        if r.status_code != 200:
            raise IOError(f"HTTP {r.status_code}")
        if (r.headers.get("content-type") or "").lower().startswith("text/html"):
            raise NotAFile("the answer is a web page, not a file")
        expected = int(r.headers.get("content-length") or 0)
        if expected and free_gb(dest.parent) - expected / 1024 ** 3 < MIN_FREE_GB:
            raise DiskLow(f"{expected / 1024 ** 2:.0f} MB would leave less than {MIN_FREE_GB:.0f} GB free")
        with tmp.open("wb") as f:
            for chunk in r.iter_content(CHUNK):
                f.write(chunk)
                digest.update(chunk)
                size += len(chunk)
                # A site that does not say how big the file is: look at the disk on the way.
                if not expected and size // CHECK_EVERY != (size - len(chunk)) // CHECK_EVERY and free_gb(dest.parent) < MIN_FREE_GB:
                    low = True
                    break
                ahead = size / (RATE_MB * 1024 ** 2) - (time.monotonic() - started)
                if ahead > 0:
                    time.sleep(min(ahead, 5))
    if low:
        tmp.unlink(missing_ok=True)
        raise DiskLow(f"stopped after {size / 1024 ** 2:.0f} MB: less than {MIN_FREE_GB:.0f} GB free")
    if expected and size != expected:
        tmp.unlink(missing_ok=True)
        raise IOError(f"got {size} bytes, the server said {expected}")
    if size == 0:
        tmp.unlink(missing_ok=True)
        raise IOError("empty file")
    os.chmod(tmp, 0o644)
    os.replace(tmp, dest)
    out: Dict[str, Any] = {"size": size, "sha256": digest.hexdigest()}
    out.update(contents(dest))
    return out


CODE = {"do", "ado", "py", "ipynb", "r", "rmd", "m", "mod", "jl", "sas", "prg", "iml"}
DATA = {"dta", "csv", "xlsx", "xls", "mat", "rds", "rdata", "sav", "wf1", "parquet", "shp", "dat", "npy"}
ARCHIVES = (".zip", ".rar")
PACKAGE = re.compile(r"复现|复制|代码|程序|数据|replication|code|data", re.I)  # the name of an archive inside the archive


def zip_name(info: zipfile.ZipInfo) -> str:
    """Archives made on Chinese Windows hold their names in GBK without saying so."""
    if not info.flag_bits & 0x800:
        try:
            return info.filename.encode("cp437").decode("gbk")
        except UnicodeError:
            pass
    return info.filename


def contents(path: Path) -> Dict[str, Any]:
    """What an archive's own list of files says: how many, and whether data and code are among them.
    Nothing is unpacked. An archive inside the archive counts as "package" when its name says so
    (附件2：复现材料.zip); "has" is left out when the list cannot tell."""
    if path.suffix.lower() not in ARCHIVES:
        return {}
    try:
        if path.suffix.lower() == ".zip":
            with zipfile.ZipFile(path) as z:
                names = [zip_name(info) for info in z.infolist() if not info.is_dir()]
        else:
            names = rar_names(path)
        if not names:
            return {"bad_zip": True}  # 世界经济 2026 no. 5 has two that were damaged on the journal's own site
    except Exception:  # noqa: BLE001 - whatever is wrong with the archive, the file is kept as the journal serves it
        return {"bad_zip": True}
    names = [n for n in names if "__MACOSX" not in n and not n.endswith(".DS_Store")]
    kinds = {n.rsplit(".", 1)[-1].lower() for n in names if "." in n}
    has = [word for word, wanted in (("data", DATA), ("code", CODE)) if kinds & wanted]
    inner = [n.rsplit("/", 1)[-1] for n in names if n.lower().endswith((".zip", ".rar", ".7z"))]
    if not has and any(PACKAGE.search(n) for n in inner):
        has = ["package"]
    return {"entries": len(names), **({"has": has} if has or not inner else {})}


def rar_names(path: Path) -> List[str]:
    """The file names in a RAR archive (formats 4 and 5), read from its headers."""
    names: List[str] = []
    end = path.stat().st_size
    with path.open("rb") as f:
        magic = f.read(8)
        if magic == b"Rar!\x1a\x07\x01\x00":
            def vint(buf: bytes, at: int) -> Tuple[int, int]:
                value = shift = 0
                while True:
                    byte = buf[at]
                    value |= (byte & 0x7F) << shift
                    at, shift = at + 1, shift + 7
                    if not byte & 0x80:
                        return value, at
            here = 8
            while here < end:
                f.seek(here)
                size, at = vint(f.read(16), 4)
                f.seek(here + at)
                head = f.read(size)
                kind, i = vint(head, 0)
                flags, i = vint(head, i)
                data = 0
                if flags & 1:
                    _, i = vint(head, i)
                if flags & 2:
                    data, i = vint(head, i)
                if kind == 4:
                    raise ValueError("encrypted headers")
                if kind == 5:
                    break
                if kind == 2:
                    about, i = vint(head, i)
                    _, i = vint(head, i)
                    _, i = vint(head, i)
                    i += 4 * bool(about & 2) + 4 * bool(about & 4)
                    _, i = vint(head, i)
                    _, i = vint(head, i)
                    length, i = vint(head, i)
                    if not about & 1:
                        names.append(head[i:i + length].decode("utf-8", "replace"))
                here += at + size + data
        elif magic[:7] == b"Rar!\x1a\x07\x00":
            here = 7
            while here + 7 <= end:
                f.seek(here)
                head = f.read(4096)
                kind, flags, size = head[2], int.from_bytes(head[3:5], "little"), int.from_bytes(head[5:7], "little")
                if size < 7 or (kind == 0x73 and flags & 0x80):
                    raise ValueError("not a header")
                data = int.from_bytes(head[7:11], "little") if kind == 0x74 or flags & 0x8000 else 0
                if kind == 0x7B:
                    break
                if kind == 0x74:
                    length, i = int.from_bytes(head[26:28], "little"), 32
                    if flags & 0x100:
                        data += int.from_bytes(head[32:36], "little") << 32
                        i += 8
                    if flags & 0xE0 != 0xE0:
                        names.append(head[i:i + length].split(b"\0")[0].decode("gbk", "replace"))
                here += size + data
        else:
            raise ValueError("not a RAR archive")
    return names


class DiskLow(Exception):
    pass


class NotAFile(IOError):
    pass


def name_file(session, item: Dict[str, str]) -> None:
    """会计研究 names a file only when it is asked for: fill in item["label"] and item["ext"]."""
    with session.head(item["url"], timeout=(20, 60), allow_redirects=True) as r:
        if r.status_code != 200:
            raise IOError(f"HTTP {r.status_code}")
        m = re.search(r"filename\*?=(?:UTF-8\'\')?\"?([^\";]+)", r.headers.get("content-disposition") or "", re.I)
    if not m:
        raise NotAFile("the site names no file")
    name = unquote(m.group(1)).strip()
    item["ext"] = ext_of(name)
    item["label"] = re.sub(r"\.[A-Za-z0-9]{1,5}$", "", name)[:200]


def public_paper(record: Dict[str, Any]) -> Dict[str, Any]:
    keep = ("journal", "year", "issue", "key", "title", "title_en", "authors", "pages", "date", "url", "cut")
    return {k: record[k] for k in keep if record.get(k)}


def pdf_text(path: Path) -> str:
    try:
        return subprocess.run(["pdftotext", str(path), "-"], capture_output=True, timeout=60).stdout.decode("utf-8", "replace")
    except (OSError, subprocess.SubprocessError):
        return ""


def tell_digest(entry: Dict[str, Any], taken: Iterable[str]) -> None:
    """金融研究 leaves most of its labels empty or writes only an author's name (2025 no. 5 - 2026 no. 1),
    and some of those files are the printed digest of the paper, not an appendix. Read which it is."""
    label = entry.get("label", "")
    if not entry["path"].startswith("jryj/") or entry["kind"] != "appendix" or "附录" in label or entry.get("read"):
        return
    text = re.sub(r"\s", "", pdf_text(STORE / entry["path"]))
    if not text:
        return
    entry["read"] = True
    renamed = entry["path"].replace("-appendix", "-digest")
    if "附录" not in text and renamed not in taken:
        (STORE / entry["path"]).rename(STORE / renamed)
        entry.update(kind="digest", path=renamed)


def download(catalog: Dict[str, Any], only: List[str], limit: int, dry: bool) -> int:
    index = load_json(STORE / INDEX_NAME, {"files": {}, "papers": {}, "failed": {}})
    taken = {entry["path"] for entry in index["files"].values()}
    order = sorted(catalog["papers"].items(), key=lambda kv: (kv[1]["year"], kv[1]["issue"]), reverse=True)
    todo = [(pid, rec, item) for pid, rec in order if rec["journal"] in only for item in rec["files"]
            if not (item["url"] in index["files"] and (STORE / index["files"][item["url"]]["path"]).exists())]
    log(f"要下载 {len(todo)} 个文件；磁盘剩余 {free_gb(STORE):.1f} GB")
    if dry:
        for pid, rec, item in todo[: limit or 40]:
            log(f"  会下载 {pid} {item['kind']}.{item['ext']} {rec['title'][:30]}")
        return 0
    for entry in index["files"].values():  # fetched before the lists of archives were read
        if entry["path"].endswith(ARCHIVES) and "has" not in entry and not entry.get("listed") and (STORE / entry["path"]).exists():
            entry.pop("bad_zip", None)
            entry.update(contents(STORE / entry["path"]), listed=True)
        elif (STORE / entry["path"]).exists():
            tell_digest(entry, taken)
    save_json(STORE / INDEX_NAME, index)
    session, done, total = _session(), 0, 0
    pages = {journal: 0 for journal in only}
    for pid, rec, item in todo:
        if limit and done >= limit:
            break
        if free_gb(STORE) < MIN_FREE_GB:
            log(f"停止：磁盘剩余 {free_gb(STORE):.1f} GB，低于 {MIN_FREE_GB:.0f} GB 的底线")
            return 3
        if pages[rec["journal"]] >= PAGES_IN_A_ROW.get(rec["journal"], 3):
            continue
        time.sleep(FILE_DELAY)
        try:
            if not item["ext"]:
                name_file(session, item)
            rel = target_path(rec, item, taken)
            result = fetch_file(session, item["url"], STORE / rel)
        except DiskLow as exc:
            log(f"停止：{pid} {exc}")
            return 3
        except Exception as exc:  # noqa: BLE001 - one file failing must not stop the others
            index["failed"][item["url"]] = {"paper": pid, "error": f"{type(exc).__name__}: {exc}"[:200], "at": now()}
            save_json(STORE / INDEX_NAME, index)
            log(f"  失败 {pid}: {exc}")
            if isinstance(exc, NotAFile):
                pages[rec["journal"]] += 1
                if pages[rec["journal"]] == PAGES_IN_A_ROW.get(rec["journal"], 3):
                    log(f"{NAMES[rec['journal']]} 返回的是网页不是文件，这次不再下这本刊")
            continue
        pages[rec["journal"]] = 0
        taken.add(rel)
        index["failed"].pop(item["url"], None)
        index["files"][item["url"]] = {"paper": pid, "path": rel, "label": item["label"], "kind": item["kind"],
                                       "source": item["url"], "fetched": now(), **result}
        tell_digest(index["files"][item["url"]], taken)
        index["papers"][pid] = public_paper(rec)
        index["updated"] = now()
        save_json(STORE / INDEX_NAME, index)
        done += 1
        total += result["size"]
        log(f"  {done}/{len(todo)} {rel} {result['size'] / 1024 ** 2:.1f} MB" + ("（压缩包打不开）" if result.get("bad_zip") else ""))
    log(f"完成：下载 {done} 个文件，{total / 1024 ** 3:.2f} GB；失败 {len(index['failed'])} 个；磁盘剩余 {free_gb(STORE):.1f} GB")
    return 0


def status(catalog: Dict[str, Any]) -> None:
    index = load_json(STORE / INDEX_NAME, {"files": {}, "papers": {}, "failed": {}})
    print("| 期刊 | 已读期数 | 论文 | 有附件的论文 | 附件 | 已下载 | 已下载大小 |\n|---|---|---|---|---|---|---|")
    for journal, name in NAMES.items():
        papers = [r for r in catalog["papers"].values() if r["journal"] == journal]
        files = [f for r in papers for f in r["files"]]
        got = [index["files"][f["url"]] for f in files if f["url"] in index["files"]]
        print(f"| {name} | {sum(1 for k in catalog['issues'] if k.startswith(journal + ':'))} | {len(papers)} | "
              f"{sum(1 for r in papers if r['files'])} | {len(files)} | {len(got)} | {sum(g['size'] for g in got) / 1024 ** 3:.2f} GB |")
    print(f"\n失败 {len(index['failed'])} 个；磁盘剩余 {free_gb(STORE):.1f} GB；目录 {STORE}")


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["scan", "download", "status"])
    parser.add_argument("--only", default=",".join(NAMES))
    parser.add_argument("--rescan", action="store_true", help="read issues again even when the catalog has them")
    parser.add_argument("--issues", type=int, default=0, help="scan only the N newest issues of each journal")
    parser.add_argument("--limit", type=int, default=0, help="download at most this many files")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    global NEWEST_ISSUES
    NEWEST_ISSUES = args.issues
    only = [j for j in args.only.split(",") if j in NAMES]
    WORKDIR.mkdir(parents=True, exist_ok=True)
    catalog = load_json(CATALOG, {"issues": {}, "papers": {}})
    if args.command == "status":
        status(catalog)
        return 0
    with (WORKDIR / "lock").open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            log("另一个进程正在运行，退出")
            return 1
        if args.command == "scan":
            http, failed = Http(), 0
            for journal in only:
                try:
                    SCANNERS[journal](http, catalog, args.rescan, args.dry_run)
                except Exception as exc:  # noqa: BLE001 - one journal failing must not stop the others
                    failed += 1
                    log(f"{NAMES[journal]} 读取失败: {type(exc).__name__}: {exc}")
            return 2 if failed else 0
        return download(catalog, only, args.limit, args.dry_run)


if __name__ == "__main__":
    sys.exit(main())
