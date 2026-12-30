"""What the site adds to each computer-science conference paper, in one file the site build reads.

    python -m scripts.cs_papers.site

Writes data/cs_papers/site.json:
  {"date", "papers": {id: {"tz", "tl", "tt", "m", "inst", "aw"}}, "conf_awards": {...}, "journal_awards": {...}}
- tz: Chinese title (describe.json);
- tl, tt, m: the arXiv radar's own summary and tags when the paper is on the radar (data/papers.json),
  else the checked description (describe.json);
- inst: author institutions from OpenAlex (sources.json), at most 8;
- aw: awards and presentation formats (awards.json), [{"n": name, "k": award|oral|spotlight, "u": source}].
Finance conference and journal awards are keyed the way the site finds those papers:
conf_awards by "source:year:normalised title", journal_awards by the journal paper id.
"""

from __future__ import annotations

import ast
import re
import datetime as dt
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIR = ROOT / "data" / "cs_papers"
RADAR = ROOT / "data" / "papers.json"
CS = ROOT / "data" / "research" / "cs-conferences.json"
OUT = DIR / "site.json"


def load(path: Path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def as_list(v):
    if isinstance(v, list):
        return v
    try:
        x = ast.literal_eval(v) if isinstance(v, str) and v.startswith("[") else []
        return x if isinstance(x, list) else []
    except (ValueError, SyntaxError):
        return []


COUNTRIES = {"united states", "china", "united kingdom", "germany", "france", "japan", "south korea", "korea",
             "singapore", "canada", "australia", "india", "switzerland", "netherlands", "italy", "spain",
             "hong kong", "taiwan", "israel", "sweden", "brazil", "russia", "united arab emirates", "belgium",
             "austria", "denmark", "norway", "finland", "ireland", "poland", "luxembourg", "saudi arabia"}
ALIASES = {"jpmorgan chase & co": "J.P. Morgan", "jpmorgan chase": "J.P. Morgan", "j.p. morgan ai research": "J.P. Morgan",
           "jp morgan": "J.P. Morgan", "jpmorgan": "J.P. Morgan"}


def canonical_org(name: str) -> str:
    """One name per institution: no "(United States)"-style country suffix, no leading "The",
    and a few known aliases (J.P. Morgan)."""
    n = re.sub(r"\s*\(([^()]*)\)\s*$", lambda m: "" if m.group(1).strip().lower() in COUNTRIES else m.group(0), name.strip())
    n = re.sub(r"^The\s+", "", n)
    return ALIASES.get(n.lower(), n)


def radar_fields(ids: set) -> dict:
    data = load(RADAR, {"papers": []})
    out = {}
    for p in data["papers"] if isinstance(data, dict) else data:
        if p.get("id") in ids:
            out[p["id"]] = {"tl": p.get("tldr_zh") or "", "tt": as_list(p.get("task_types")), "m": as_list(p.get("methods"))}
    return out


def build() -> dict:
    rows = load(CS, {"rows": []})["rows"]
    describe, sources, awards = load(DIR / "describe.json", {}), load(DIR / "sources.json", {}), load(DIR / "awards.json", {"awards": []})["awards"]
    radar = radar_fields({r["radar"] for r in rows if r.get("radar")})
    zh_names, inst_zh = load(ROOT / "data" / "org_names_zh.json", {}), {}
    papers = {}
    for r in rows:
        d, s = describe.get(r["id"]) or {}, sources.get(r["id"]) or {}
        rf = radar.get(r.get("radar") or "") or {}
        entry = {"tz": d.get("tz") or ""}
        tl, tt, m = (rf.get("tl"), rf.get("tt"), rf.get("m")) if rf.get("tl") else (d.get("tl"), d.get("tt"), d.get("m"))
        if tl:
            entry.update(tl=tl, tt=list(tt or [])[:2], m=list(m or [])[:2])
        if s.get("inst"):
            names = []
            for raw in s["inst"]:
                c = canonical_org(raw)
                if c not in names:
                    names.append(c)
                if zh_names.get(raw) and not zh_names.get(c):
                    inst_zh[c] = zh_names[raw]
            entry["inst"] = names[:8]
        papers[r["id"]] = {k: v for k, v in entry.items() if v}
    conf_awards, journal_awards = {}, {}
    for a in awards:
        item = {"n": a["award"], "k": a["kind"], "u": a.get("source_url") or ""}
        ref = a["ref"]
        if ref["kind"] == "cs" and ref["id"] in papers:
            papers[ref["id"]].setdefault("aw", []).append(item)
        elif ref["kind"] == "conf":
            conf_awards.setdefault(ref["id"], []).append(item)
        elif ref["kind"] == "journal":
            journal_awards.setdefault(ref["id"], []).append(item)
    for p in papers.values():  # a formal award before an oral or spotlight
        p.get("aw", []).sort(key=lambda x: x["k"] != "award")
    result = {"date": dt.date.today().isoformat(), "papers": {k: v for k, v in papers.items() if v},
              "conf_awards": conf_awards, "journal_awards": journal_awards, "inst_zh": inst_zh}
    OUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return result


def main() -> int:
    r = build()
    p = r["papers"].values()
    print(f"site.json: {len(r['papers'])} papers, {sum('tz' in x for x in p)} with a Chinese title, "
          f"{sum('tl' in x for x in p)} with a summary, {sum('inst' in x for x in p)} with institutions, "
          f"{sum('aw' in x for x in p)} with awards; {len(r['conf_awards'])} conference and "
          f"{len(r['journal_awards'])} journal papers with awards; {OUT.stat().st_size // 1024} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
