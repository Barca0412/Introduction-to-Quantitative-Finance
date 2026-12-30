"""Abstracts, author institutions and presentation format for the finance papers of the
computer-science conferences (data/research/cs-conferences.json).

    python -m scripts.cs_papers.fetch [--limit N]

Writes data/cs_papers/sources.json, one entry per paper id:
    {"abstract": str, "inst": [institution names], "via": "openalex-doi|openalex-title|s2|acl|openreview|none",
     "format": "oral|spotlight|poster|" (OpenReview venues only), "fetched": "YYYY-MM-DD"}

The abstract is only an input for the Chinese summary; the site never shows it. Resumes:
papers already fetched are skipped. Public APIs, no keys. Standard library only.
"""

from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONF = ROOT / "data" / "research" / "cs-conferences.json"
OUT_DIR = ROOT / "data" / "cs_papers"
SOURCES = OUT_DIR / "sources.json"
UA = {"User-Agent": "paper-metadata-check/1.0"}


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def get(url: str, as_json: bool = True, tries: int = 3):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                body = r.read()
            return json.loads(body) if as_json else body.decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code == 429 or e.code >= 500:
                time.sleep(3 * (i + 1))
                continue
            return None
        except Exception:
            time.sleep(2 * (i + 1))
    return None


def inverted(ii) -> str:
    if not ii:
        return ""
    pos = [(p, w) for w, ps in ii.items() for p in ps]
    return " ".join(w for _, w in sorted(pos))


def institutions(work) -> list:
    seen = []
    for a in (work or {}).get("authorships") or []:
        for i in a.get("institutions") or []:
            name = i.get("display_name")
            if name and name not in seen:
                seen.append(name)
    return seen


def openalex(row):
    if row["id"].startswith("doi:"):
        w = get("https://api.openalex.org/works/doi:" + urllib.parse.quote(row["id"][4:]))
        if w:
            return w, "openalex-doi"
    q = urllib.parse.quote(re.sub(r"[,:|]", " ", row["t"])[:200])
    res = get(f"https://api.openalex.org/works?filter=title.search:{q}&per_page=5")
    for w in (res or {}).get("results") or []:
        if norm(w.get("title")) == norm(row["t"]):
            return w, "openalex-title"
    return None, ""


def semantic_scholar(row) -> str:
    if row["id"].startswith("doi:"):
        p = get("https://api.semanticscholar.org/graph/v1/paper/DOI:" + urllib.parse.quote(row["id"][4:]) + "?fields=title,abstract")
    else:
        p = get("https://api.semanticscholar.org/graph/v1/paper/search/match?query=" + urllib.parse.quote(row["t"][:250]) + "&fields=title,abstract")
        p = ((p or {}).get("data") or [None])[0]
    time.sleep(1.1)
    if p and p.get("abstract") and norm(p.get("title")) == norm(row["t"]):
        return p["abstract"]
    return ""


def acl(row) -> str:
    u = row.get("u") or ""
    if "aclanthology.org" not in u:
        return ""
    page = get(u, as_json=False)
    m = re.search(r'acl-abstract[^>]*>.*?<span>(.*?)</span>', page or "", re.S)
    return html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip() if m else ""


FORMAT = re.compile(r"\b(oral|spotlight|poster)\b", re.I)


def openreview(row):
    """(abstract, format) from OpenReview, by forum id in the url or by exact title."""
    u = row.get("u") or ""
    note = None
    m = re.search(r"openreview\.net/(?:forum|pdf)\?id=([\w-]+)", u)
    if m:
        res = get("https://api2.openreview.net/notes?id=" + m.group(1))
        note = ((res or {}).get("notes") or [None])[0]
    if note is None and row["venue"] in ("neurips", "icml", "iclr"):
        group = {"neurips": "NeurIPS.cc", "icml": "ICML.cc", "iclr": "ICLR.cc"}[row["venue"]]
        res = get("https://api2.openreview.net/notes/search?term=" + urllib.parse.quote(row["t"][:150])
                  + f"&type=terms&content=title&group={group}&limit=5")
        for n in (res or {}).get("notes") or []:
            if norm(n["content"].get("title", {}).get("value")) == norm(row["t"]):
                note = n
                break
    if not note:
        return "", ""
    c = note.get("content") or {}
    venue = (c.get("venue") or {}).get("value") or ""
    f = FORMAT.search(venue)
    return ((c.get("abstract") or {}).get("value") or "").strip(), (f.group(1).lower() if f else "")


def fetch_one(row) -> dict:
    w, via = openalex(row)
    abstract, inst = inverted((w or {}).get("abstract_inverted_index")), institutions(w)
    fmt = ""
    if row["venue"] in ("neurips", "icml", "iclr") or "openreview.net" in (row.get("u") or ""):
        a2, fmt = openreview(row)
        if not abstract and a2:
            abstract, via = a2, "openreview"
    if not abstract:
        a3 = acl(row)
        if a3:
            abstract, via = a3, "acl"
    if not abstract:
        a4 = semantic_scholar(row)
        if a4:
            abstract, via = a4, "s2"
    return {"abstract": abstract, "inst": inst, "via": via or "none", "format": fmt,
            "fetched": dt.date.today().isoformat()}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--workers", type=int, default=5)
    ap.add_argument("--retry-missing", action="store_true", help="fetch again the papers that got no abstract")
    args = ap.parse_args(argv)
    rows = json.loads(CONF.read_text(encoding="utf-8"))["rows"]
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    done = json.loads(SOURCES.read_text(encoding="utf-8")) if SOURCES.exists() else {}
    todo = [r for r in rows if r["id"] not in done or (args.retry_missing and not done[r["id"]]["abstract"])]
    if args.limit:
        todo = todo[: args.limit]
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for i, (r, result) in enumerate(zip(todo, pool.map(fetch_one, todo)), 1):
            done[r["id"]] = result
            if not (i % 25 == 0 or i == len(todo)):
                continue
            SOURCES.write_text(json.dumps(done, ensure_ascii=False, indent=0), encoding="utf-8")
            have = sum(1 for v in done.values() if v["abstract"])
            print(f"{i}/{len(todo)} fetched; {have}/{len(done)} with abstract", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
