"""Collect the research that overseas institutions publish for free on their own sites.

    python -m scripts.overseas.collect [--days 365] [--only aqr,gmo]

Reads scripts/overseas/sources.yaml, adds new articles to data/overseas/items.json and writes
one line per source to data/overseas/collect_log.jsonl. Only the title, the publish date, the
site's own short description and the link are kept; article bodies are never stored.

An article is kept only with a real publish date (from the article page's metadata, a date
pattern given for that site, the list page or the feed). Pages without one are remembered in
`seen` so they are not fetched again. Each source reads at most `limit` article pages a run,
newest first, so the first run fills the last year over a few weeks.
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urljoin, urlsplit

import yaml

from scripts.news import fetchers

ROOT = Path(__file__).resolve().parents[2]
SOURCES_FILE = Path(__file__).with_name("sources.yaml")
DATA_DIR = ROOT / "data" / "overseas"
ITEMS_FILE = DATA_DIR / "items.json"
LOG_FILE = DATA_DIR / "collect_log.jsonl"
DEFAULT_LIMIT = 40
DELAY = 1.0          # seconds between requests to the same site
SUMMARY_CHARS = 500
MAX_SITEMAPS = 40    # child sitemaps read per source

MONTHS = ("January February March April May June July August September October November December").split()
_MONTH = {m[:3].lower(): i + 1 for i, m in enumerate(MONTHS)}


# --------------------------------------------------------------------------
# Sources and stored items
# --------------------------------------------------------------------------

def load_sources(path: Path = SOURCES_FILE) -> List[Dict[str, Any]]:
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    sources = data.get("sources") or []
    ids = [s["id"] for s in sources]
    if len(ids) != len(set(ids)):
        raise SystemExit("sources.yaml: duplicate id")
    for s in sources:
        for key in ("id", "name", "name_en", "home", "kind", "config"):
            if not s.get(key):
                raise SystemExit(f"sources.yaml {s.get('id')}: missing {key}")
        if s["kind"] not in FETCHERS:
            raise SystemExit(f"sources.yaml {s['id']}: unknown kind {s['kind']}")
    return sources


def load_store(path: Path = ITEMS_FILE) -> Dict[str, Any]:
    if not path.exists():
        return {"items": [], "seen": {}}
    data = json.loads(path.read_text(encoding="utf-8"))
    return {"items": data.get("items") or [], "seen": data.get("seen") or {}}


def save_store(store: Dict[str, Any], path: Path = ITEMS_FILE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    store["items"].sort(key=lambda it: (it["date"], it["id"]), reverse=True)
    path.write_text(json.dumps(store, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


# --------------------------------------------------------------------------
# Dates and page metadata
# --------------------------------------------------------------------------

def parse_day(value: Optional[str]) -> Optional[date]:
    """'2026-11-11T08:00:00.0000000Z', '>2026-11-11…', 'November 11, 2026', '11 Nov 2026',
    'Mon, 24 Aug 2026 18:42:00 +0000' -> a date; anything else -> None."""
    if not value:
        return None
    s = html.unescape(str(value)).strip().lstrip(">").strip()
    m = re.match(r"(20\d\d)-(\d\d)-(\d\d)", s)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
    m = re.search(r"\b([A-Z][a-z]{2,8})\.? (\d{1,2}),? (20\d\d)\b", s)
    if m and m.group(1)[:3].lower() in _MONTH:
        day, month, year = int(m.group(2)), _MONTH[m.group(1)[:3].lower()], int(m.group(3))
    else:
        m = re.search(r"\b(\d{1,2}) ([A-Z][a-z]{2,8})\.? (20\d\d)\b", s)
        if not (m and m.group(2)[:3].lower() in _MONTH):
            return None
        day, month, year = int(m.group(1)), _MONTH[m.group(2)[:3].lower()], int(m.group(3))
    try:
        return date(year, month, day)
    except ValueError:
        return None


_TITLE = [r'<meta[^>]+property="og:title"[^>]+content="([^"]*)"', r'<meta[^>]+content="([^"]*)"[^>]+property="og:title"',
          r"<title[^>]*>(.*?)</title>"]
_DESC = [r'<meta[^>]+property="og:description"[^>]+content="([^"]*)"', r'<meta[^>]+content="([^"]*)"[^>]+property="og:description"',
         r'<meta[^>]+name="description"[^>]+content="([^"]*)"', r'<meta[^>]+content="([^"]*)"[^>]+name="description"']
_DATE = [r'<meta[^>]+property="article:published_time"[^>]+content="([^"]*)"',
         r'<meta[^>]+content="([^"]*)"[^>]+property="article:published_time"',
         r'"datePublished"\s*:\s*"([^"]+)"',
         r'<meta[^>]+name="(?:date|publish[-_]?date|dc\.date|article\.published|pubdate)"[^>]+content="([^"]*)"',
         r'<time[^>]+datetime="([^"]+)"']


def _first(patterns: List[str], text: str) -> str:
    for pattern in patterns:
        m = re.search(pattern, text, re.I | re.S)
        if m and m.group(1).strip():
            return m.group(1).strip()
    return ""


def page_info(text: str, date_pattern: str = "") -> Dict[str, Any]:
    """Title, description and publish date of an article page. A site's own date pattern
    (config.date) comes first; then the usual metadata. No date found -> date None."""
    raw = ""
    if date_pattern:
        m = re.search(date_pattern, text, re.S)
        raw = m.group(1) if m else ""
    raw = raw or _first(_DATE, text)
    title = re.sub(r"\s*[|–-]\s*(PIMCO|Dimensional|Man Group|Goldman Sachs|J\.P\. Morgan.*|Invesco.*|GMO|Oaktree.*|Acadian.*)\s*$",
                   "", fetchers.clean_text(_first(_TITLE, text), 300))
    summary = re.sub(r"<[^>]+>", " ", html.unescape(_first(_DESC, text)))  # some sites put HTML in the description
    return {"title": title, "summary": fetchers.clean_text(summary, SUMMARY_CHARS), "date": parse_day(raw)}


# --------------------------------------------------------------------------
# Fetchers: each returns candidates (url, title, date or None, summary); dated ones are
# final, undated ones get their article page read (up to the source's limit).
# --------------------------------------------------------------------------

Candidate = Tuple[str, str, Optional[date], str]


def _path(url: str) -> str:
    return urlsplit(url).path


def sitemap_urls(source: Dict[str, Any], since: date, http: Callable) -> List[Candidate]:
    config = source["config"]
    todo, seen_maps, entries = [config["url"]], 0, []
    while todo and seen_maps < MAX_SITEMAPS:
        xml = fetchers.decode_xml(http(todo.pop(0), DELAY).content)
        seen_maps += 1
        children = re.findall(r"<sitemap>\s*<loc>\s*([^<\s]+)\s*</loc>", xml)
        if children:
            todo += [c for c in children if re.search(config.get("child", "."), c)]
            continue
        for loc, mod in re.findall(r"<url>\s*<loc>\s*([^<\s]+)\s*</loc>(?:\s*<lastmod>\s*([^<\s]+)\s*</lastmod>)?", xml):
            if not re.search(config["pattern"], _path(loc)) or any(x in loc for x in config.get("exclude") or []):
                continue
            lastmod = parse_day(mod)
            if lastmod and lastmod < since:
                continue  # last edited before the window: published before it too
            entries.append((loc, lastmod))
    if not entries and seen_maps == 0:
        raise fetchers.FetchError("no sitemap read")
    entries.sort(key=lambda e: e[1] or date.min, reverse=True)
    return [(url, "", None, "") for url, _ in entries]


def list_urls(source: Dict[str, Any], since: date, http: Callable) -> List[Candidate]:
    config = source["config"]
    response = http(config["url"], DELAY)
    out, seen = [], set()
    for href in re.findall(r'href="([^"#?]+)"', response.text):
        url = urljoin(response.url, html.unescape(href))
        if (url in seen or urlsplit(url).netloc != urlsplit(response.url).netloc or not re.search(config["pattern"], _path(url))
                or any(x in url for x in config.get("exclude") or [])):
            continue
        seen.add(url)
        out.append((url, "", None, ""))
    if not out:
        raise fetchers.FetchError("no article links on the list page")
    return out


def list_dated(source: Dict[str, Any], since: date, http: Callable) -> List[Candidate]:
    config = source["config"]
    response = http(config["url"], DELAY)
    out, seen = [], set()
    for groups in re.findall(config["pattern"], response.text, re.S):
        href, title, raw_date = groups[:3]
        summary = groups[3] if len(groups) > 3 else ""
        url = urljoin(response.url, html.unescape(href))
        day = parse_day(raw_date)
        if url in seen or not day:
            continue
        seen.add(url)
        out.append((url, fetchers.clean_text(html.unescape(title), 300), day, fetchers.clean_text(html.unescape(summary), SUMMARY_CHARS)))
    if not out:
        raise fetchers.FetchError("no dated articles on the list page")
    return out


def rss(source: Dict[str, Any], since: date, http: Callable) -> List[Candidate]:
    since_dt = datetime(since.year, since.month, since.day, tzinfo=timezone.utc)
    shim = {"id": source["id"], "name": source["name"], "group": "overseas", "config": source["config"]}
    items = fetchers.fetch_rss(shim, since_dt, http)
    return [(it["url"], it["title"], parse_day(it["published"]) if it.get("date_kind") == "published" else None, it.get("summary", ""))
            for it in items]


FETCHERS: Dict[str, Callable] = {"sitemap": sitemap_urls, "list": list_urls, "list_dated": list_dated, "rss": rss}


def collect_source(source: Dict[str, Any], store: Dict[str, Any], since: date, http: Callable = fetchers.get,
                   today: Optional[date] = None) -> Dict[str, Any]:
    """New items of one source added to store; returns the log line."""
    today = today or datetime.now(timezone.utc).date()
    known = {it["id"] for it in store["items"]} | set(store["seen"])
    limit = int(source.get("limit") or DEFAULT_LIMIT)
    log = {"source": source["id"], "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "new": 0, "pages": 0}
    try:
        candidates = FETCHERS[source["kind"]](source, since, http)
    except Exception as exc:  # one site failing must not stop the others
        log["error"] = f"{type(exc).__name__}: {exc}"[:300]
        return log
    log["candidates"] = len(candidates)
    for url, title, day, summary in candidates:
        uid = fetchers.item_id(url)
        if uid in known:
            continue
        known.add(uid)
        if day is None:
            if log["pages"] >= limit:
                known.discard(uid)  # not read this run: try again next time
                continue
            log["pages"] += 1
            try:
                info = page_info(http(url, DELAY).text, source["config"].get("date", ""))
            except Exception:
                known.discard(uid)
                continue
            day, title, summary = info["date"], title or info["title"], summary or info["summary"]
            if not day:
                store["seen"][uid] = "no date"
                continue
        if day > today + timedelta(days=1) or not title:
            store["seen"][uid] = "bad date or title"
            continue
        if day < since:
            store["seen"][uid] = "before the window"
            continue
        store["items"].append({"id": uid, "src": source["id"], "title": title, "url": url, "date": day.isoformat(),
                               "summary": summary, "fetched": log["at"]})
        log["new"] += 1
    return log


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--days", type=int, default=365, help="keep articles published in the last N days")
    parser.add_argument("--only", default="", help="comma-separated source ids")
    args = parser.parse_args(argv)
    sources = load_sources()
    if args.only:
        wanted = set(args.only.split(","))
        sources = [s for s in sources if s["id"] in wanted]
    since = datetime.now(timezone.utc).date() - timedelta(days=args.days)
    store = load_store()
    logs = [collect_source(s, store, since) for s in sources]
    save_store(store)
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    with LOG_FILE.open("a", encoding="utf-8") as f:
        for line in logs:
            f.write(json.dumps(line, ensure_ascii=False) + "\n")
    names = {s["id"]: s["name"] for s in sources}
    print("| 机构 | 新增 | 读文章页 | 候选 | 问题 |\n|---|---|---|---|---|")
    for line in logs:
        print(f"| {names[line['source']]} | {line['new']} | {line['pages']} | {line.get('candidates', '')} | {line.get('error', '')} |")
    print(f"\n共 {len(store['items'])} 篇（近 {args.days} 天）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
