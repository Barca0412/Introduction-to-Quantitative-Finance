"""Paper awards and presentation formats, matched to the papers the site lists.

    python -m scripts.cs_papers.awards

Inputs:
  data/cs_papers/awards-raw/*.json   official award lists, {"entries": [{venue, year, award, title,
                                     authors, source_url, kind?}], "missing": [...]}
  data/cs_papers/sources.json        OpenReview presentation format (oral / spotlight) per CS paper
  data/research/cs-conferences.json  CS conference papers
  data/conferences/site.json         finance conference papers (optional)
  data/journals/items.json           journal papers (optional)
Writes data/cs_papers/awards.json: {"date", "awards": [{"ref": {"kind": "cs|conf|journal", "id"},
"venue", "year", "award", "kind": "award|oral|spotlight", "source_url"}]} and
data/cs_papers/awards-unmatched.json with list entries that matched no paper (most are not
finance papers, which is expected).

A list entry matches a paper of the same venue whose normalised title is equal, or, failing that,
whose title words overlap by at least 90% and whose author list shares the first author's surname.
"""

from __future__ import annotations

import datetime as dt
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "cs_papers" / "awards-raw"
SOURCES = ROOT / "data" / "cs_papers" / "sources.json"
OUT = ROOT / "data" / "cs_papers" / "awards.json"
UNMATCHED = ROOT / "data" / "cs_papers" / "awards-unmatched.json"
CS = ROOT / "data" / "research" / "cs-conferences.json"
CONF = ROOT / "data" / "conferences" / "site.json"
JOURNALS = ROOT / "data" / "journals" / "items.json"
OPENREVIEW_VENUES = {"neurips": "NeurIPS", "icml": "ICML", "iclr": "ICLR"}


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9\u4e00-\u9fff]", "", (s or "").lower())


def words(s: str) -> set:
    return set(re.findall(r"[a-z0-9]+", (s or "").lower()))


def surname(name: str) -> str:
    parts = re.findall(r"[a-z]+", (name or "").lower())
    return parts[-1] if parts else ""


def load(path: Path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def candidates() -> dict:
    """venue -> list of (ref, title, authors)."""
    out = {}
    for r in load(CS, {"rows": []})["rows"]:
        out.setdefault(r["venue"], []).append(({"kind": "cs", "id": r["id"]}, r["t"], r.get("a") or [], r["year"]))
    conf = load(CONF, {"items": []})
    for x in conf.get("items", []):
        authors = [a.strip() for a in re.split(r",|，|、", x.get("a") or "") if a.strip()]
        ref = {"kind": "conf", "id": f"{x['s']}:{x['y']}:{norm(x['t'])[:60]}"}
        out.setdefault(x["s"], []).append((ref, x["t"], authors, x["y"]))
    j = load(JOURNALS, {"items": []})
    for x in (j["items"] if isinstance(j, dict) else j):
        out.setdefault(x["src"], []).append(({"kind": "journal", "id": x["id"]}, x["title"], x.get("authors") or [], None))
    return out


def match(entry: dict, pool: list):
    t = norm(entry["title"])
    if len(t) < 6:
        return None
    exact = [c for c in pool if norm(c[1]) == t]
    if exact:
        same_year = [c for c in exact if c[3] in (None, entry.get("year"))]
        return (same_year or exact)[0]
    first = surname((entry.get("authors") or [""])[0])
    w = words(entry["title"])
    for c in pool:
        cw = words(c[1])
        if not w or not cw:
            continue
        overlap = len(w & cw) / max(len(w), len(cw))
        if overlap >= 0.9 and first and any(surname(a) == first for a in c[2]):
            return c
    return None


def build() -> dict:
    pool = candidates()
    awards, unmatched, seen = [], [], set()
    for f in sorted(RAW.glob("*.json")):
        for e in load(f, {}).get("entries", []):
            # 「… in Banking (Runner-Up)」: a note the list appends to the title belongs to the award
            note = re.search(r"\s*\((runner[- ]?up|honou?rable mention|winner)\)\s*$", e["title"], re.I)
            if note:
                e = {**e, "title": e["title"][:note.start()], "award": f"{e['award']} ({note.group(1)})"}
            c = match(e, pool.get(e["venue"], []))
            if not c:
                unmatched.append({**e, "file": f.name})
                continue
            key = (c[0]["kind"], c[0]["id"], e["award"])
            if key in seen:
                continue
            seen.add(key)
            awards.append({"ref": c[0], "venue": e["venue"], "year": e["year"], "award": e["award"],
                           "kind": "award", "source_url": e.get("source_url") or ""})
    rows = {r["id"]: r for r in load(CS, {"rows": []})["rows"]}
    for pid, s in load(SOURCES, {}).items():
        fmt = s.get("format")
        r = rows.get(pid)
        if fmt in ("oral", "spotlight") and r:
            awards.append({"ref": {"kind": "cs", "id": pid}, "venue": r["venue"], "year": r["year"],
                           "award": f"{OPENREVIEW_VENUES.get(r['venue'], r['venue'].upper())} {r['year']} {fmt.capitalize()}",
                           "kind": fmt, "source_url": "https://openreview.net/"})
    result = {"date": dt.date.today().isoformat(), "awards": awards}
    OUT.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    UNMATCHED.write_text(json.dumps(unmatched, ensure_ascii=False, indent=1), encoding="utf-8")
    return result


def main() -> int:
    r = build()
    by = {}
    for a in r["awards"]:
        by[(a["ref"]["kind"], a["kind"])] = by.get((a["ref"]["kind"], a["kind"]), 0) + 1
    print("matched:", ", ".join(f"{k[0]}/{k[1]} {v}" for k, v in sorted(by.items())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
