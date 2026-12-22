#!/usr/bin/env python3
"""Keep a copy of the data, code and appendix files Chinese journals publish with their papers.

Runs on the web server, which is inside China (two of the journal sites do not answer from abroad):

    python3 server_journal_sync.py scan      [--only sj,cie,erj] [--issues N] [--rescan] [--dry-run]
    python3 server_journal_sync.py download  [--only sj,cie,erj] [--limit N] [--dry-run]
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

The site is polite to the journals: one request at a time, PAGE_DELAY seconds between pages,
FILE_DELAY between files, downloads no faster than RATE_MB megabytes a second. There is no cap on
file size or on the total; the one limit protects the web site, which shares the disk: when less
than MIN_FREE_GB would be left, download stops and says so (exit code 3).

Settings (environment variables):
  JOURNAL_WORKDIR   default ~/iqf-library-sync/journals
  JOURNAL_STORE     default WORKDIR/files (move to WEBROOT/files/journals once the daily library
                    sync leaves that folder alone)
Needs Python 3.8+ and requests. Downloaded archives are never unpacked: a zip is only listed.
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
import sys
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

WORKDIR = Path(os.environ.get("JOURNAL_WORKDIR", str(Path.home() / "iqf-library-sync" / "journals")))
STORE = Path(os.environ.get("JOURNAL_STORE", str(WORKDIR / "files")))
CATALOG = WORKDIR / "catalog.json"
INDEX_NAME = "index.json"

UA = "FinPaperRadar-journals/0.1 (+https://quant.hfthnu.com)"
PAGE_DELAY = 2.0
FILE_DELAY = 5.0
RATE_MB = 4.0
MIN_FREE_GB = 10.0
CHUNK = 256 * 1024
NEWEST_ISSUES = 0  # scan --issues N: only the N newest issues of each journal (0: all)

SJ = "https://sjjj.magtech.com.cn"
SJ_FIRST = (2023, 10)
CIE = "http://ciejournal.ajcass.com"
CIE_FIRST_YEAR = 2024
ERJ_API = "https://api.ajcass.com/api"
ERJ_SITE = "https://erj.ajcass.com"
ERJ_ID = 201803050001
ERJ_FIRST = (2025, 1)

NAMES = {"sj": "世界经济", "cie": "中国工业经济", "erj": "经济研究"}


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
    return not rescan and position >= 2 and issue_key(journal, year, issue) in catalog["issues"]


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


SCANNERS: Dict[str, Callable[[Http, Dict[str, Any], bool, bool], None]] = {"sj": scan_sj, "cie": scan_cie, "erj": scan_erj}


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
    digest, size, started = hashlib.sha256(), 0, time.monotonic()
    with session.get(url, stream=True, timeout=(20, 120)) as r:
        if r.status_code != 200:
            raise IOError(f"HTTP {r.status_code}")
        expected = int(r.headers.get("content-length") or 0)
        if expected and free_gb(dest.parent) - expected / 1024 ** 3 < MIN_FREE_GB:
            raise DiskLow(f"{expected / 1024 ** 2:.0f} MB would leave less than {MIN_FREE_GB:.0f} GB free")
        with tmp.open("wb") as f:
            for chunk in r.iter_content(CHUNK):
                f.write(chunk)
                digest.update(chunk)
                size += len(chunk)
                ahead = size / (RATE_MB * 1024 ** 2) - (time.monotonic() - started)
                if ahead > 0:
                    time.sleep(min(ahead, 5))
    if expected and size != expected:
        tmp.unlink(missing_ok=True)
        raise IOError(f"got {size} bytes, the server said {expected}")
    if size == 0:
        tmp.unlink(missing_ok=True)
        raise IOError("empty file")
    os.chmod(tmp, 0o644)
    os.replace(tmp, dest)
    out: Dict[str, Any] = {"size": size, "sha256": digest.hexdigest()}
    if dest.suffix.lower() == ".zip":
        try:
            with zipfile.ZipFile(dest) as z:  # listed only, never unpacked
                out["entries"] = len(z.namelist())
        except zipfile.BadZipFile:
            out["bad_zip"] = True
    return out


class DiskLow(Exception):
    pass


def public_paper(record: Dict[str, Any]) -> Dict[str, Any]:
    keep = ("journal", "year", "issue", "key", "title", "title_en", "authors", "pages", "date", "url")
    return {k: record[k] for k in keep if record.get(k)}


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
    session, done, total = _session(), 0, 0
    for pid, rec, item in todo:
        if limit and done >= limit:
            break
        if free_gb(STORE) < MIN_FREE_GB:
            log(f"停止：磁盘剩余 {free_gb(STORE):.1f} GB，低于 {MIN_FREE_GB:.0f} GB 的底线")
            return 3
        rel = target_path(rec, item, taken)
        time.sleep(FILE_DELAY)
        try:
            result = fetch_file(session, item["url"], STORE / rel)
        except DiskLow as exc:
            log(f"停止：{pid} {exc}")
            return 3
        except Exception as exc:  # noqa: BLE001 - one file failing must not stop the others
            index["failed"][item["url"]] = {"paper": pid, "error": f"{type(exc).__name__}: {exc}"[:200], "at": now()}
            save_json(STORE / INDEX_NAME, index)
            log(f"  失败 {pid}: {exc}")
            continue
        taken.add(rel)
        index["failed"].pop(item["url"], None)
        index["files"][item["url"]] = {"paper": pid, "path": rel, "label": item["label"], "kind": item["kind"],
                                       "source": item["url"], "fetched": now(), **result}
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
    parser.add_argument("--only", default="sj,cie,erj")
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
