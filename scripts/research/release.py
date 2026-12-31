"""The scholar directory and the finance papers of computer-science conferences, kept between
runs in the GitHub Release `research-data`.

    python -m scripts.research.release build CATALOG   # narrow a full catalog into data/research/
    python -m scripts.research.release restore [--site-only]
    python -m scripts.research.release stage DIR       # copy the files under their release names, for upload

CATALOG is the catalog written by the research pipeline (catalog.json: scholars from the NBER
directory and their homepages, their working papers, and the reviewed conference lists). Only what
the site shows is kept:

  scholars    finance scholars: members of the NBER programmes on finance (FINANCE_PROGRAMMES);
              AI x finance scholars: anyone, economist or computer scientist, with at least one
              AI x finance paper. A scholar can be both;
  works       those scholars' working papers, each marked finance or not by its topics;
  conferences finance papers at the 14 computer-science conferences, with the AI judgement.

A manifest carries the SHA-256 of each file; restore writes nothing unless every file matches it,
so a half-uploaded release never reaches the site. Downloads use the public release URL, so the
site build needs no token. Standard library only.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data" / "research"
TAG = os.environ.get("RESEARCH_RELEASE_TAG", "research-data")
REPOSITORY = os.environ.get("GITHUB_REPOSITORY", "Barca0412/Introduction-to-Quantitative-Finance")
# Two authors whose names one source gives in characters, as their papers print them (Crossref).
PRINTED_NAMES = {"胡惠康": "Huikang Hu", "島野拓也": "Takuya Shimano"}
FILES = ("scholars.json", "scholar-works.json", "cs-conferences.json")
MANIFEST = "manifest.json"
PREFIX = "research-"

# NBER programmes whose members count as finance scholars. Working groups are not used: a scholar
# joins one by co-writing a single paper in it, which brings in labour and health economists.
FINANCE_PROGRAMMES = ("asset-pricing", "corporate-finance", "international-finance-and-macroeconomics", "monetary-economics")
# Topics (labels of the research catalog) that make a working paper a finance paper.
FINANCE_TOPICS = frozenset({
    "asset-pricing", "trading", "portfolio-risk", "derivatives", "credit-banking", "corporate-finance",
    "fin-nlp", "crypto-defi", "macro-policy", "insurance-household", "market-structure", "general",
})


def fetch(url: str):
    """The body, or None for 404."""
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "iqf-research"})
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.read()
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise


def digest(body: bytes) -> str:
    return hashlib.sha256(body).hexdigest()


def dump(value) -> bytes:
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")


# Profile aggregators are not a scholar's own homepage; the page their papers were read from is.
AGGREGATORS = ("research.com", "wikipedia.org", "scholar.google.", "linkedin.com", "ideas.repec.org", "ssrn.com")


def homepage(person: dict) -> str:
    home = person.get("home") or ""
    if any(host in home for host in AGGREGATORS):
        return person.get("index") or ""
    return home


def is_finance_scholar(person: dict) -> bool:
    """A member of one of the NBER programmes on finance."""
    return person.get("field") != "cs" and bool(set(person.get("programs") or ()) & set(FINANCE_PROGRAMMES))


def is_ai_finance_scholar(person: dict) -> bool:
    """Anyone with at least one AI x finance paper."""
    return (person.get("cross") or 0) > 0


# Topics too broad to find a scholar by.
BROAD_TOPICS = frozenset({"general", "other"})


def is_finance_work(work: dict) -> bool:
    return bool(work.get("cross")) or bool(set(work.get("topics") or ()) & FINANCE_TOPICS)


def narrow(catalog: dict) -> dict:
    """The three site files from a full catalog."""
    people = [p for p in catalog["people"] if is_finance_scholar(p) or is_ai_finance_scholar(p)]
    ids = {p["id"] for p in people}
    works, finance, cross, total = [], {}, {}, {}
    cross_topics = {}  # scholar -> topic -> number of their AI x finance papers on it
    for w in catalog["works"]:
        mine = [p for p in w.get("people") or () if p in ids]
        if not mine:
            continue
        fin = is_finance_work(w)
        for p in mine:
            total[p] = total.get(p, 0) + 1
            finance[p] = finance.get(p, 0) + fin
            cross[p] = cross.get(p, 0) + bool(w.get("cross"))
            if w.get("cross"):
                for t in w.get("topics") or ():
                    if t not in BROAD_TOPICS:
                        cross_topics.setdefault(p, {})[t] = cross_topics.get(p, {}).get(t, 0) + 1
        row = {"id": w["id"], "t": w["title"], "d": w.get("date") or "", "u": w.get("url") or "", "k": w["kind"],
               "a": w.get("authors") or [], "p": mine, "f": int(fin), "x": int(bool(w.get("cross")))}
        versions = [{"n": v.get("name") or v.get("type") or "", "u": v.get("url") or "", "d": v.get("date") or ""}
                    for v in w.get("versions") or () if v.get("url")]
        if versions:
            row["v"] = versions
        meetings = [{"m": m["meeting"], "u": m.get("url") or "", "d": m.get("date") or ""} for m in w.get("meetings") or ()]
        if meetings:
            row["m"] = meetings
        works.append(row)
    works.sort(key=lambda r: r["d"], reverse=True)
    coverage = catalog["coverage"]
    fin_people = [p for p in people if is_finance_scholar(p)]
    labels = catalog.get("labels") or {}
    topic_people = {}
    for pid, topics in cross_topics.items():
        for t in topics:
            topic_people[t] = topic_people.get(t, 0) + 1
    scholars = {
        "date": catalog["date"],
        "rules": {"programmes": list(FINANCE_PROGRAMMES), "topics": sorted(FINANCE_TOPICS)},
        # Every NBER programme and working group, so the page can show what is in the directory and
        # what is not. count: members in this directory (programmes outside it have none).
        "programmes": [{"id": x["id"], "zh": x["zh"], "en": x["en"], "in": x["id"] in FINANCE_PROGRAMMES,
                        "count": sum(x["id"] in (p.get("programs") or ()) for p in fin_people)} for x in coverage["programs"]],
        "groups": [{"id": g["id"], "zh": g["zh"], "en": g["en"]} for g in coverage["groups"]],
        "roster": coverage.get("roster") or 0,
        "sources": {"roster": coverage.get("source") or "", "directory": coverage.get("directory") or ""},
        # Topics of AI x finance papers, by the number of scholars who wrote on each.
        "topics": [{"id": t, "zh": (labels.get(t) or [t, t])[0], "en": (labels.get(t) or [t, t])[1], "count": n}
                   for t, n in sorted(topic_people.items(), key=lambda x: (-x[1], x[0]))],
        "people": [{
            "id": p["id"], "name": p["name"], "zh": p.get("zh") or "", "org": p.get("org") or "",
            "role": p.get("role") or "", "field": p["field"], "programs": list(p.get("programs") or ()),
            "fin": is_finance_scholar(p), "ai": is_ai_finance_scholar(p),
            "xt": [t for t, _ in sorted(cross_topics.get(p["id"], {}).items(), key=lambda x: (-x[1], x[0]))],
            "home": homepage(p), "url": p.get("url") or "", "reviewed": p.get("reviewed") or "",
            "n": total.get(p["id"], 0), "nf": finance.get(p["id"], 0), "nx": cross.get(p["id"], 0),
        } for p in sorted(people, key=lambda p: (-finance.get(p["id"], 0), p["name"]))],
    }
    conf = catalog["conferences"]
    rows = [{
        "id": r["id"], "venue": r["venue"], "year": r["year"], "t": r["title"], "a": [PRINTED_NAMES.get(n, n) for n in r.get("authors") or []],
        "track": r["track"], "u": r.get("url") or "", "ai": r["ai"], "radar": r.get("radar") or "", "checked": r.get("checked") or "",
    } for r in conf["rows"]]
    conferences = {"date": catalog["date"], "venues": conf["venues"], "coverage": [
        {k: c.get(k, 0) for k in ("venue", "year", "scanned", "selected", "yes", "no", "pending")} for c in conf["coverage"]
    ], "rows": rows}
    return {"scholars.json": scholars, "scholar-works.json": {"date": catalog["date"], "works": works}, "cs-conferences.json": conferences}


def build(catalog_path: Path, directory: Path = DATA_DIR) -> dict:
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    files = {name: dump(value) for name, value in narrow(catalog).items()}
    directory.mkdir(parents=True, exist_ok=True)
    for name, body in files.items():
        (directory / name).write_bytes(body)
    manifest = {"date": catalog["date"], "files": {name: {"sha256": digest(body), "bytes": len(body)} for name, body in files.items()}}
    (directory / MANIFEST).write_bytes(dump(manifest))
    return manifest


def restore(site_only: bool = False, directory: Path = DATA_DIR, get=fetch) -> bool:
    """Writes the files only when all of them match the manifest. site_only is accepted for the
    same call as the other releases; every file here is a site file."""
    base = f"https://github.com/{REPOSITORY}/releases/download/{TAG}/{PREFIX}"
    raw = get(base + MANIFEST)
    if raw is None:
        return False
    manifest = json.loads(raw)
    bodies = {}
    for name in FILES:
        body = get(base + name)
        meta = manifest["files"].get(name)
        if body is None or not meta or digest(body) != meta["sha256"]:
            raise ValueError(f"research release: {name} is missing or does not match the manifest")
        bodies[name] = body
    directory.mkdir(parents=True, exist_ok=True)
    for name, body in bodies.items():
        (directory / name).write_bytes(body)
    (directory / MANIFEST).write_bytes(raw)
    return True


def stage(directory: Path, target: Path) -> list:
    target.mkdir(parents=True, exist_ok=True)
    copied = []
    for name in (*FILES, MANIFEST):
        shutil.copyfile(directory / name, target / (PREFIX + name))
        copied.append(PREFIX + name)
    return copied


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("build", "restore", "stage"))
    parser.add_argument("target", nargs="?")
    parser.add_argument("--site-only", action="store_true")
    args = parser.parse_args(argv)
    if args.command == "restore":
        print("restored" if restore(args.site_only) else "nothing to restore (no release yet)")
    elif not args.target:
        parser.error(f"{args.command} needs a path")
    elif args.command == "build":
        manifest = build(Path(args.target))
        print("built: " + ", ".join(f"{k} {v['bytes'] // 1024} KB" for k, v in manifest["files"].items()))
    else:
        print("staged: " + ", ".join(stage(DATA_DIR, Path(args.target))))
    return 0


if __name__ == "__main__":
    sys.exit(main())
