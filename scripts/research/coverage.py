"""The site's paper index: every paper it has gone through, and what it did with each.

    python -m scripts.research.coverage build SNAPSHOT_DIR OUT.json.gz [--venues DIR] [--radar data/papers.json]

An AI asking "does the site have this paper?" needs three answers kept apart:
  studied   the site read the full text (a breakdown exists);
  listed    the site lists it (radar, conference list, journal library, a scholar's works);
  screened  the site went through it and judged it not AI x finance
            (a paper of the fully screened conferences that was not selected, or an arXiv paper the
            radar fetched and scored below the site's bar).
A paper the index does not hold was never seen; `scope` says what was gone through, so the AI can
tell "outside what the site covers" from "inside it and missing".

Inputs:
  SNAPSHOT_DIR  the data/v1 snapshot the Agent serves (catalog.json and its parts), so every id
                here is one the Agent's own tools accept;
  --venues      the full proceedings of the screened conferences (venue_library parquet files);
  --radar       every paper the radar fetched, with its relevance (data/papers.json).
The index is for the Agent's lookup only and is not published on the site.
"""

from __future__ import annotations

import argparse
import gzip
import json
import re
import sys
import unicodedata
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

ROOT = Path(__file__).resolve().parents[2]
VERSION = 1
# The conferences the site screens in full (scripts/research/conferences.py VENUES).
SCREENED_VENUES = {
    "aaai": "AAAI", "acl": "ACL", "acm-mm": "ACM MM", "cikm": "CIKM", "emnlp": "EMNLP", "icaif": "ICAIF",
    "iclr": "ICLR", "icml": "ICML", "ijcai": "IJCAI", "kdd": "KDD", "neurips": "NeurIPS", "sigir": "SIGIR",
    "wsdm": "WSDM", "www": "WWW",
}
RANK = {"screened": 0, "listed": 1, "studied": 2}
# Which listed record a merged entry points to, best first: the one whose page says most.
DATASET_ORDER = ["papers", "cs_conference_papers", "library_papers", "journal_papers", "scholar_papers", "meetings"]
ARXIV = re.compile(r"(?:arxiv\.org/(?:abs|pdf)/|arxiv:)?(\d{4}\.\d{4,5})(?:v\d+)?", re.I)
DOI = re.compile(r"10\.\d{4,9}/\S+", re.I)


def norm(title: str) -> str:
    """Title key: letters and digits only, lower case, accents folded."""
    text = unicodedata.normalize("NFKD", title or "")
    return re.sub(r"[^0-9a-z\u4e00-\u9fff]", "", "".join(c for c in text if not unicodedata.combining(c)).lower())


def clean_doi(value: Any) -> str:
    match = DOI.search(str(value or ""))
    return match.group(0).rstrip(".").lower() if match else ""


def arxiv_of(*values: Any) -> str:
    for value in values:
        text = str(value or "")
        if re.fullmatch(r"\d{4}\.\d{4,5}(?:v\d+)?", text) or "arxiv" in text.lower():
            match = ARXIV.search(text)
            if match:
                return match.group(1)
    return ""


def _parts(snapshot: Path, name: str) -> List[Dict[str, Any]]:
    catalog = json.loads((snapshot / "catalog.json").read_text(encoding="utf-8"))
    entry = catalog["datasets"].get(name)
    rows: List[Dict[str, Any]] = []
    for part in (entry or {}).get("parts", []):
        body = json.loads((snapshot / part["file"]).read_text(encoding="utf-8"))
        rows.extend(body["records"] if isinstance(body, dict) else body)
    return rows


def _studied_ids(snapshot: Path) -> set:
    catalog = json.loads((snapshot / "catalog.json").read_text(encoding="utf-8"))
    ids = set()
    for part in (catalog.get("studies") or {}).get("parts", []):
        body = json.loads((snapshot / part["file"]).read_text(encoding="utf-8"))
        ids.update((body.get("studies") or body) if isinstance(body, dict) else [])
    return ids


def _year(value: Any) -> Optional[int]:
    match = re.match(r"(\d{4})", str(value or ""))
    return int(match.group(1)) if match else None


class Index:
    """Entries merged by DOI, arXiv id and title key."""

    def __init__(self) -> None:
        self.entries: List[Dict[str, Any]] = []
        self.by: Dict[str, int] = {}

    def add(self, *, title: str, source: str, year: Optional[int], status: str, doi: str = "", arxiv: str = "",
            url: str = "", dataset: str = "", record_id: str = "") -> None:
        key = norm(title)
        if not key:
            return
        keys = [k for k in ("doi:" + doi if doi else "", "arxiv:" + arxiv if arxiv else "", "t:" + key) if k]
        found = next((self.by[k] for k in keys if k in self.by), None)
        if found is None:
            found = len(self.entries)
            self.entries.append({"t": title.strip(), "s": [], "y": year, "d": doi, "a": arxiv, "u": url, "st": status})
        entry = self.entries[found]
        if source and source not in entry["s"]:
            entry["s"].append(source)
        entry["d"] = entry["d"] or doi
        entry["a"] = entry["a"] or arxiv
        entry["u"] = entry["u"] or url
        entry["y"] = entry["y"] or year
        if RANK[status] > RANK[entry["st"]]:
            entry["st"] = status
        if dataset and (not entry.get("ds") or DATASET_ORDER.index(dataset) < DATASET_ORDER.index(entry["ds"])):
            entry["ds"], entry["id"] = dataset, record_id
        for k in keys:
            self.by.setdefault(k, found)


def build(snapshot: Path, venues_dir: Path, radar_file: Optional[Path]) -> Dict[str, Any]:
    index = Index()
    studied = _studied_ids(snapshot)

    # What the site lists, from the snapshot the Agent serves.
    for r in _parts(snapshot, "papers"):
        arxiv = arxiv_of(r["id"], r.get("url"))
        venue = (r.get("venue") or {}).get("name") if isinstance(r.get("venue"), dict) else None
        index.add(title=r.get("title", ""), source="arXiv radar" if arxiv else (venue or "radar"),
                  year=_year(r.get("date")), status="studied" if r["id"] in studied else "listed",
                  doi=clean_doi(r.get("doi") or (r["id"] if r["id"].startswith("doi:") else "")), arxiv=arxiv,
                  url=r.get("url", ""), dataset="papers", record_id=r["id"])
    for r in _parts(snapshot, "cs_conference_papers"):
        venue = (r.get("venue") or {}).get("name", "")
        index.add(title=r.get("title", ""), source=venue, year=_year(r.get("year")),
                  status="studied" if r.get("has_study") else "listed", doi=clean_doi(r["id"].removeprefix("cs:")),
                  url=r.get("url", ""), dataset="cs_conference_papers", record_id=r["id"])
    for r in _parts(snapshot, "library_papers"):
        venue = (r.get("venue") or {}).get("name", "") if isinstance(r.get("venue"), dict) else ""
        index.add(title=r.get("title", ""), source=venue, year=_year(r.get("year") or r.get("date")), status="listed",
                  doi=clean_doi(r.get("doi")), arxiv=arxiv_of(r.get("url")), url=r.get("url", ""),
                  dataset="library_papers", record_id=r["id"])
    journals: Dict[str, Dict[str, Any]] = {}
    for r in _parts(snapshot, "journal_papers"):
        journal = r.get("journal") or {}
        name = journal.get("name_en") or journal.get("name") or ""
        year = _year(r.get("date"))
        held = journals.setdefault(journal.get("id", name), {"name": name, "years": set()})
        if year:
            held["years"].add(year)
        index.add(title=r.get("title", ""), source=name, year=year, status="listed", doi=clean_doi(r.get("doi")),
                  url=r.get("url", ""), dataset="journal_papers", record_id=r["id"])
    for r in _parts(snapshot, "scholar_papers"):
        index.add(title=r.get("title", ""), source="scholar works", year=_year(r.get("date")), status="listed",
                  doi=clean_doi(r.get("doi") or r.get("url")), arxiv=arxiv_of(r.get("url"), r["id"].removeprefix("scholar-paper:")),
                  url=r.get("url", ""), dataset="scholar_papers", record_id=r["id"])

    # Finance meeting programs: every talk of the programs the site keeps (a talk is not yet a published paper).
    meetings: Dict[str, set] = {}
    for r in _parts(snapshot, "meetings"):
        name = r.get("name") or str(r.get("conference") or "").upper()
        year = _year(r.get("meeting_date"))
        if year:
            meetings.setdefault(name, set()).add(year)
        index.add(title=r.get("title", ""), source=name, year=year, status="listed", url=r.get("url", ""),
                  dataset="meetings", record_id=r["id"])

    # What the site went through and did not list.
    conferences: Dict[str, set] = {}
    import pyarrow.parquet as pq
    for path in sorted(venues_dir.glob("*.parquet")):
        venue = path.stem.rsplit("-", 1)[0]
        if venue not in SCREENED_VENUES:
            continue
        for r in pq.read_table(path, columns=["title", "year", "doi", "url", "arxiv_id"]).to_pylist():
            conferences.setdefault(venue, set()).add(r["year"])
            index.add(title=r["title"] or "", source=SCREENED_VENUES[venue], year=r["year"], status="screened",
                      doi=clean_doi(r.get("doi")), arxiv=arxiv_of(r.get("arxiv_id")), url=r.get("url") or "")
    radar = {"papers": 0, "from": None, "to": None}
    if radar_file and radar_file.exists():
        papers = json.loads(radar_file.read_text(encoding="utf-8"))
        for r in papers["papers"] if isinstance(papers, dict) else papers:
            arxiv = arxiv_of(r["id"])
            if not arxiv:
                continue
            date = str(r.get("published_date") or "")[:10]
            radar["papers"] += 1
            radar["from"] = min(filter(None, [radar["from"], date])) if date else radar["from"]
            radar["to"] = max(filter(None, [radar["to"], date])) if date else radar["to"]
            index.add(title=r.get("title", ""), source=("arXiv " + (r.get("primary_category") or "")).strip(), year=_year(date),
                      status="screened", doi=clean_doi(r.get("doi")), arxiv=arxiv, url=r.get("abs_link") or "")
    from scripts.arxiv_radar.config import ARXIV_CATEGORIES

    scope = {
        "conferences": {SCREENED_VENUES[v]: f"{min(y)}-{max(y)}" for v, y in sorted(conferences.items())},
        "conference_note": "Every paper these conferences published in these years (main track, findings, and the ACL/EMNLP "
                           "industry tracks), screened by title and abstract for AI x finance. Workshops are not included.",
        "arxiv": {"categories": list(ARXIV_CATEGORIES), "papers": radar["papers"], "from": radar["from"], "to": radar["to"],
                  "note": "Papers the daily radar fetched from these categories (cross-lists included) and scored for AI x "
                          "finance; the site lists those it scored relevant that use an AI method."},
        "journals": {j["name"]: f"{min(j['years'])}-{max(j['years'])}" for j in sorted(journals.values(), key=lambda j: j["name"])
                     if j["years"]},
        "journal_note": "Every paper these journals published in these years.",
        "meetings": {name: f"{min(y)}-{max(y)}" for name, y in sorted(meetings.items())},
        "meeting_note": "Every talk on these finance meetings' programs in these years, as the programs list them. A talk found here "
                        "is on the program; it may not be published yet.",
        "outside": "Anything else (other conferences and journals, SSRN, other arXiv categories, earlier years) the site has "
                   "not gone through: a paper missing from the index there says nothing about it. Search elsewhere.",
    }
    entries = index.entries
    for entry in entries:
        entry["s"] = ", ".join(entry["s"])
        for k in [k for k, v in entry.items() if v in ("", None)]:
            del entry[k]
    counts = {s: sum(e["st"] == s for e in entries) for s in RANK}
    return {"version": VERSION, "counts": {"papers": len(entries), **counts}, "scope": scope, "papers": entries}


def write(index: Dict[str, Any], out: Path) -> int:
    body = json.dumps(index, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    out.write_bytes(gzip.compress(body, mtime=0))
    return out.stat().st_size


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("snapshot", type=Path)
    b.add_argument("out", type=Path)
    b.add_argument("--venues", type=Path, default=ROOT / "data" / "venue_library")
    b.add_argument("--radar", type=Path, default=ROOT / "data" / "papers.json")
    args = parser.parse_args(argv)
    index = build(args.snapshot, args.venues, args.radar)
    size = write(index, args.out)
    print(json.dumps({**index["counts"], "bytes": size}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
