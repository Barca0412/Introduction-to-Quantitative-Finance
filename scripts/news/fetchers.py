"""Fetchers for the weekly AI x finance news sources (sources.yaml).

Every fetcher returns a list of items (plain dicts, see make_item): title, link, date,
a short plain-text summary. Only what a reader sees in a feed or a list page is kept;
article bodies are never stored.

The RSS and sitemap logic is adapted from AI Pulse (test_info_fetch/fetchers/rss.py and
sitemap.py), kept small and dependency-light. The browser fetcher (playwright) is only
imported when a "browser" source runs.
"""

from __future__ import annotations

import hashlib
import html
import json
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import urljoin, urlsplit, urlunsplit

import requests

# A browser User-Agent: several sources (Akamai/Cloudflare) reject library defaults.
# Same choice as AI Pulse.
USER_AGENT = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
TIMEOUT = 30
SUMMARY_CHARS = 600
PAGE_META_LIMIT = 40     # page fetches per sitemap source per run
CST = timezone(timedelta(hours=8))


class FetchError(RuntimeError):
    pass


# --------------------------------------------------------------------------
# Items
# --------------------------------------------------------------------------

def normalize_url(url: str) -> str:
    """Drop the fragment, utm_* parameters and a trailing slash, for dedup."""
    parts = urlsplit(url.strip())
    query = "&".join(q for q in parts.query.split("&") if q and not q.lower().startswith("utm_"))
    path = parts.path.rstrip("/") or "/"
    return urlunsplit((parts.scheme.lower() or "https", parts.netloc.lower(), path, query, ""))


def item_id(url: str) -> str:
    return hashlib.sha1(normalize_url(url).encode("utf-8")).hexdigest()[:16]


def clean_text(text: Any, limit: int = SUMMARY_CHARS) -> str:
    """HTML to one line of plain text."""
    text = re.sub(r"<(script|style)\b.*?</\1>", " ", str(text or ""), flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text).replace("　", " ")
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def to_iso(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_date(value: Any, default_tz: timezone = timezone.utc) -> Optional[datetime]:
    """ISO strings, 'YYYY-MM-DD HH:MM:SS', epoch seconds or milliseconds."""
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)) or (isinstance(value, str) and value.isdigit()):
        seconds = float(value)
        if seconds > 1e12:
            seconds /= 1000
        return datetime.fromtimestamp(seconds, tz=timezone.utc)
    text = str(value).strip().replace("Z", "+00:00")
    for candidate in (text, text.replace(" ", "T")):
        try:
            dt = datetime.fromisoformat(candidate)
            return dt if dt.tzinfo else dt.replace(tzinfo=default_tz)
        except ValueError:
            continue
    return None


def make_item(source: Dict[str, Any], title: str, url: str, published: Optional[datetime],
              summary: str = "", date_kind: str = "published") -> Dict[str, Any]:
    now = datetime.now(timezone.utc)
    if published is None:
        published, date_kind = now, "first_seen"
    return {
        "id": item_id(url),
        "source_id": source["id"],
        "source_name": source["name"],
        "group": source["group"],
        "lang": source.get("lang", "en"),
        "title": clean_text(title, 300),
        "url": url.strip(),
        "published": to_iso(published),
        # published = the source's publish time; lastmod = sitemap edit time (an upper
        # bound, not the publish date); first_seen = the source gives no date.
        "date_kind": date_kind,
        "summary": clean_text(summary),
        "fetched_at": to_iso(now),
    }


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

_last_request: Dict[str, float] = {}

# Sites that ask automated clients to say who they are: this User-Agent instead of the browser one.
# SEC: "Sample Company Name AdminContact@<sample company domain>.com" (sec.gov/os/accessing-edgar-data);
# the address is the platform's public newsletter mailbox (decided 2027-01-02).
HOST_USER_AGENTS = {"www.sec.gov": "AI + Finance Open Platform AI_Finance@hfthnu.com"}


def get(url: str, delay: float = 0, referer: str = "", session: Optional[requests.Session] = None) -> requests.Response:
    """GET with the browser UA, honouring a per-host delay (robots.txt Crawl-delay)."""
    host = urlsplit(url).netloc
    wait = _last_request.get(host, 0) + delay - time.monotonic()
    if wait > 0:
        time.sleep(wait)
    headers = {"User-Agent": HOST_USER_AGENTS.get(host, USER_AGENT)}
    if referer:
        headers["Referer"] = referer
    try:
        response = (session or requests).get(url, headers=headers, timeout=TIMEOUT)
    finally:
        _last_request[host] = time.monotonic()
    if response.status_code >= 400:
        raise FetchError(f"HTTP {response.status_code} for {url}")
    return response


# --------------------------------------------------------------------------
# RSS / Atom
# --------------------------------------------------------------------------

def fetch_rss(source: Dict[str, Any], since: datetime, http: Callable = get) -> List[Dict[str, Any]]:
    import feedparser

    response = http(source["config"]["url"], source.get("delay", 0))
    feed = feedparser.parse(response.content)
    if not feed.entries:
        raise FetchError("empty or invalid feed")
    items = []
    for entry in feed.entries:
        parsed = entry.get("published_parsed") or entry.get("updated_parsed")
        published = datetime(*parsed[:6], tzinfo=timezone.utc) if parsed else None
        if published and published < since:
            continue
        link = entry.get("link", "")
        if not link or not entry.get("title"):
            continue
        items.append(make_item(source, entry["title"], link, published, entry.get("summary", "")))
    return items


# --------------------------------------------------------------------------
# Sitemaps (no titles: optionally read <title> and the description from the page)
# --------------------------------------------------------------------------

_URL_BLOCK = re.compile(r"<url>(.*?)</url>", re.S)
_LOC = re.compile(r"<loc>\s*([^<\s]+)\s*</loc>")
_LASTMOD = re.compile(r"<lastmod>\s*([^<\s]+)\s*</lastmod>")


def decode_xml(content: bytes) -> str:
    """Sitemaps are UTF-8, except HSBC's, which is UTF-16 with a BOM."""
    if content[:2] in (b"\xff\xfe", b"\xfe\xff") or content[1:2] == b"\x00":
        return content.decode("utf-16")
    return content.decode("utf-8", "replace")


def sitemap_entries(xml: str, path: str, exclude: List[str]) -> List[tuple]:
    out = []
    for block in _URL_BLOCK.findall(xml):
        loc = _LOC.search(block)
        if not loc:
            continue
        url = loc.group(1)
        if path not in url or any(re.search(pattern, url) for pattern in exclude):
            continue
        lastmod = _LASTMOD.search(block)
        out.append((url, parse_date(lastmod.group(1)) if lastmod else None))
    return out


def slug_title(url: str) -> str:
    slug = url.rstrip("/").rsplit("/", 1)[-1]
    return re.sub(r"[-_]+", " ", slug).strip().capitalize()


_META = {
    "title": [r'<meta[^>]+property="og:title"[^>]+content="([^"]*)"', r"<title[^>]*>(.*?)</title>"],
    "description": [r'<meta[^>]+property="og:description"[^>]+content="([^"]*)"',
                    r'<meta[^>]+name="description"[^>]+content="([^"]*)"'],
    "published": [r'<meta[^>]+property="article:published_time"[^>]+content="([^"]*)"',
                  r'"datePublished"\s*:\s*"([^"]+)"'],
}


def page_meta(html_text: str) -> Dict[str, str]:
    out = {}
    for key, patterns in _META.items():
        for pattern in patterns:
            match = re.search(pattern, html_text, re.I | re.S)
            if match and match.group(1).strip():
                out[key] = clean_text(match.group(1), 600)
                break
    return out


def fetch_sitemap(source: Dict[str, Any], since: datetime, http: Callable = get,
                  known: Optional[set] = None) -> List[Dict[str, Any]]:
    config = source["config"]
    xml = decode_xml(http(config["url"], source.get("delay", 0)).content)
    entries = sitemap_entries(xml, config.get("path", ""), config.get("exclude") or [])
    if not entries:
        raise FetchError("no matching URLs in the sitemap")
    known = known or set()
    bulk = bulk_lastmod_days(entries)
    # Sitemaps without <lastmod> (MAS) would need "new since last run"; all of ours have it.
    fresh = [(url, mod) for url, mod in entries
             if mod and mod >= since and item_id(url) not in known and not old_year_in_url(url, since)]
    fresh.sort(key=lambda e: e[1], reverse=True)
    items = []
    for n, (url, lastmod) in enumerate(fresh):
        title, summary, published, kind = slug_title(url), "", lastmod, "lastmod"
        if config.get("page_meta") and n < PAGE_META_LIMIT:
            try:
                meta = page_meta(http(url, source.get("delay", 0)).text)
                title = meta.get("title") or title
                summary = meta.get("description", "")
                if parse_date(meta.get("published")):
                    published, kind = parse_date(meta["published"]), "published"
            except (FetchError, requests.RequestException):
                pass
        if kind == "lastmod" and lastmod.date() in bulk:
            continue  # the site re-stamped many pages that day: the date says nothing
        if published < since:
            continue
        items.append(make_item(source, title, url, published, summary, kind))
    return items


BULK_LASTMOD = 15


def bulk_lastmod_days(entries: List[tuple]) -> set:
    """Days on which at least BULK_LASTMOD matching pages were 'modified': a site rebuild
    (BlackRock stamped all 120 newsroom pages 2026-11-20), not 120 new press releases."""
    from collections import Counter

    counts = Counter(mod.date() for _, mod in entries if mod)
    return {day for day, n in counts.items() if n >= BULK_LASTMOD}


def old_year_in_url(url: str, since: datetime) -> bool:
    """/press-releases/2022/... or /2022-blackrock-... is not this week's news."""
    match = re.search(r"/(20\d\d)(?:/|-)", url)
    return bool(match) and int(match.group(1)) < since.year


# --------------------------------------------------------------------------
# JSON list endpoints used by the sites' own pages
# --------------------------------------------------------------------------

def _wallstreetcn(data: Dict[str, Any]) -> List[tuple]:
    out = []
    for entry in (data.get("data") or {}).get("items") or []:
        res = entry.get("resource") or {}
        if entry.get("resource_type") not in (None, "article") or not res.get("title"):
            continue
        url = res.get("uri") or f"https://wallstreetcn.com/articles/{res.get('id')}"
        out.append((res["title"], url, parse_date(res.get("display_time")), res.get("content_short", "")))
    return out


def _sina(data: Dict[str, Any]) -> List[tuple]:
    rows = ((data.get("result") or {}).get("data")) or []
    return [(r.get("title", ""), r.get("url", ""), parse_date(r.get("ctime")), r.get("intro", "")) for r in rows]


def _yicai(data: List[Dict[str, Any]]) -> List[tuple]:
    out = []
    for r in data or []:
        url = r.get("url") or r.get("NewsUrl") or ""
        if url.startswith("/"):
            url = "https://www.yicai.com" + url
        out.append((r.get("NewsTitle", ""), url, parse_date(r.get("CreateDate"), CST), r.get("NewsNotes") or ""))
    return out


def _nfra(data: Dict[str, Any]) -> List[tuple]:
    """金融监管总局: the list its own pages load (cbircweb/DocInfo/SelectDocByItemIdAndChild)."""
    out = []
    for r in ((data.get("data") or {}).get("rows")) or []:
        if not r.get("docId"):
            continue
        url = f"https://www.nfra.gov.cn/cn/view/pages/ItemDetail.html?docId={r['docId']}&generaltype={r.get('generaltype') or 0}"
        title = re.sub(r"\s+", " ", r.get("docTitle") or r.get("docSubtitle") or "").strip()
        out.append((title, url, parse_date(r.get("publishDate"), CST), r.get("docSummary") or ""))
    return out


def _federalregister(data: Dict[str, Any]) -> List[tuple]:
    """Federal Register API (documents.json): rules and proposed rules of the US financial agencies.
    The list of agencies and the search term are in the URL; a document that names several agencies
    is one document with one link."""
    out = []
    for r in data.get("results") or []:
        agencies = "、".join(a["name"] for a in r.get("agencies") or [] if a.get("name"))
        kind = {"Rule": "Final rule", "Proposed Rule": "Proposed rule"}.get(r.get("type"), r.get("type") or "")
        lead = " | ".join(x for x in (agencies, kind) if x)
        summary = f"{lead}. {r.get('abstract') or ''}".strip() if lead else (r.get("abstract") or "")
        out.append((r.get("title") or "", r.get("html_url") or "", parse_date(r.get("publication_date")), summary))
    return out


JSON_PARSERS = {"wallstreetcn": _wallstreetcn, "sina": _sina, "yicai": _yicai, "nfra": _nfra,
                "federalregister": _federalregister}


def fetch_json(source: Dict[str, Any], since: datetime, http: Callable = get) -> List[Dict[str, Any]]:
    config = source["config"]
    response = http(config["url"], source.get("delay", 0), config.get("referer", ""))
    try:
        rows = JSON_PARSERS[config["parser"]](response.json())
    except (ValueError, AttributeError) as exc:
        raise FetchError(f"unexpected JSON: {exc}") from exc
    items = [make_item(source, title, url, published, summary)
             for title, url, published, summary in rows
             if title and url.startswith("http") and (published is None or published >= since)]
    if not rows:
        raise FetchError("no rows in the JSON response")
    return items


# --------------------------------------------------------------------------
# HTML list pages
# --------------------------------------------------------------------------

def html_links(pattern: str, text: str, today: Optional[datetime] = None) -> List[tuple]:
    """(url, title, date) from a list page. The pattern has either four plain groups (url, yyyymm, dd,
    title), or the named groups url, title, m, d and an optional y (groups may nest). A list that shows
    only month and day (证监会) gets the year that puts the date on or before today (Beijing time)."""
    regex = re.compile(pattern, re.S)
    today = (today or datetime.now(CST)).astimezone(CST)
    out = []
    for match in regex.finditer(text):
        if "url" in regex.groupindex:
            g = match.groupdict()
            url, title, month, day = g["url"], g["title"], g["m"], g["d"]
            year = int(g["y"]) if g.get("y") else today.year
        else:
            url, yyyymm, day, title = match.groups()
            year, month = int(yyyymm[:4]), yyyymm[4:]
        try:
            published = datetime(year, int(month), int(day), 12, tzinfo=CST)
            if "url" in regex.groupindex and not match.groupdict().get("y") and published > today + timedelta(days=1):
                published = published.replace(year=year - 1)
        except ValueError:
            published = None
        out.append((url, html.unescape(re.sub(r"\s+", " ", title)).strip(), published))
    return out


def fetch_html(source: Dict[str, Any], since: datetime, http: Callable = get) -> List[Dict[str, Any]]:
    """A list page whose links carry the date (see html_links). Relative links are resolved against
    config.base, else the page itself."""
    config = source["config"]
    response = http(config["url"], source.get("delay", 0))
    response.encoding = response.encoding if "charset" in response.headers.get("content-type", "") else "utf-8"
    seen, items = set(), []
    for url, title, published in html_links(config["link_pattern"], response.text):
        url = urljoin(config.get("base", config["url"]), url)
        if url in seen or len(title) < 4:
            continue
        seen.add(url)
        if published and published < since:
            continue
        items.append(make_item(source, title, url, published))
    if not seen:
        raise FetchError("no links matched the list pattern")
    return items


# --------------------------------------------------------------------------
# Browser (财联社): the page's own API needs a signature, so render the page instead
# --------------------------------------------------------------------------

def fetch_browser(source: Dict[str, Any], since: datetime, http: Callable = get) -> List[Dict[str, Any]]:
    from playwright.sync_api import sync_playwright

    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    config = source["config"]
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        try:
            # From GitHub's runners the page is slow to arrive (2 timeouts in 7 days, 2026-12): wait for the
            # first bytes only, then for the article links, and try a second time before giving up.
            for attempt in (1, 2):
                page = browser.new_page(user_agent=USER_AGENT)
                try:
                    # The page never fires "load" (ads, polling): wait for the article links instead.
                    page.goto(config["url"], timeout=90_000, wait_until="commit")
                    page.wait_for_selector('a[href*="/detail/"]', timeout=90_000)
                    page.wait_for_timeout(2_000)
                    links = page.evaluate(
                        """() => [...document.querySelectorAll('a[href*="/detail/"]')]
                               .map(a => ({href: a.getAttribute('href'), text: a.innerText.trim()}))""")
                    break
                except PlaywrightTimeout:
                    if attempt == 2:
                        raise
                finally:
                    page.close()
        finally:
            browser.close()
    return browser_items(source, links)


def browser_items(source: Dict[str, Any], links: List[Dict[str, str]]) -> List[Dict[str, Any]]:
    """The list shows no dates: items get the first-seen time (date_kind first_seen)."""
    seen, items = set(), []
    for link in links:
        title = clean_text(link.get("text"), 200)
        url = urljoin(source["config"].get("base", source["config"]["url"]), link.get("href") or "")
        if len(title) < 6 or url in seen or "/detail/" not in url:
            continue
        seen.add(url)
        items.append(make_item(source, title, url, None))
    if not items:
        raise FetchError("no article links on the rendered page")
    return items


FETCHERS = {"rss": fetch_rss, "sitemap": fetch_sitemap, "json": fetch_json,
            "html": fetch_html, "browser": fetch_browser}
