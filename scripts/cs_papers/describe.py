"""Chinese title, one-line summary and radar tags for the computer-science conference papers,
written by model subagents in batches and checked here before they are kept.

    python -m scripts.cs_papers.describe export DIR [--batch 40]
    python -m scripts.cs_papers.describe import DIR [--by NAME]

export writes DIR/batch_NNN.json (papers with no accepted description yet) and DIR/tags.json.
Each paper carries "need": "full" (abstract known: tz, tl, tt, m) or "tz" (no abstract, or the
paper is already described by the arXiv radar: only the Chinese title).
import reads DIR/answer_NNN*.json, {"answers": [{"id", "tz", "tl", "tt", "m"}]}, and keeps an
answer only when it passes check(); rejected ones are listed in DIR/rejected.json for a rewrite.
Accepted answers go to data/cs_papers/describe.json.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONF = ROOT / "data" / "research" / "cs-conferences.json"
SOURCES = ROOT / "data" / "cs_papers" / "sources.json"
DESCRIBE = ROOT / "data" / "cs_papers" / "describe.json"
TAXONOMY = ROOT / "docs" / "public" / "arxiv-data" / "taxonomy.json"
FALLBACK_TAXONOMY = {
    "task_types": ["forecasting", "pricing", "decision", "signal-mining", "understanding",
                   "risk-assessment", "generation", "simulation", "multi-task"],
    "methods": ["llm-agent", "llm", "rl", "deep-ts", "graph", "generative", "classic-ml", "econometrics", "other"],
}
CJK = re.compile(r"[\u4e00-\u9fff]")
NUM = re.compile(r"\d+(?:\.\d+)?")
BANNED = ("摘要未", "仅据标题", "未提供摘要", "摘要缺失", "根据标题")


def load(path: Path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def tags() -> dict:
    t = load(TAXONOMY, None)
    if not t:
        return {k: [[i, i] for i in v] for k, v in FALLBACK_TAXONOMY.items()}
    return {"task_types": [[o["id"], o["zh"]] for o in t["task_types"]], "methods": [[o["id"], o["zh"]] for o in t["methods"]]}


def numbers(text: str) -> set:
    return {n.lstrip("0") or "0" for n in NUM.findall(text.replace(",", "").replace("，", ""))}


WORDS = {w: i for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen "
                                       "fourteen fifteen sixteen seventeen eighteen nineteen twenty".split())}
EN_SCALE = {"k": 1e3, "thousand": 1e3, "m": 1e6, "million": 1e6, "mn": 1e6, "b": 1e9, "bn": 1e9, "billion": 1e9,
            "t": 1e12, "trillion": 1e12}
ZH_SCALE = {"千": 1e3, "万": 1e4, "十万": 1e5, "百万": 1e6, "千万": 1e7, "亿": 1e8, "十亿": 1e9, "百亿": 1e10, "千亿": 1e11, "万亿": 1e12}
EN_NUM = re.compile(r"(\d+(?:\.\d+)?)(?:[\s-]*(trillion|billion|million|thousand|bn|mn|[kmbt])(?![a-z]))?", re.I)
ZH_NUM = re.compile(r"(\d+(?:\.\d+)?)\s*(万亿|千亿|百亿|十亿|千万|百万|十万|亿|万|千)?")


def values(source: str) -> list:
    """Every number of the source, also scaled by a following million / billion / K / M / B, and
    numbers written as words (one to twenty)."""
    text = source.replace(",", "")
    out = []
    for m in EN_NUM.finditer(text):
        v = float(m.group(1))
        out.append(v)
        if m.group(2):
            out.append(v * EN_SCALE[m.group(2).lower()])
    out += [float(WORDS[w]) for w in re.findall(r"[a-z]+", source.lower()) if w in WORDS]
    return out


def invented(summary: str, source: str) -> set:
    """Numbers of the Chinese summary found in the source neither as written nor converted
    (1.43亿 for 143 million, 40亿 for 4B, 万 and 千 the same way)."""
    have = values(source)
    out = set()
    for m in ZH_NUM.finditer(summary.replace(",", "").replace("，", "")):
        v = float(m.group(1))
        scaled = v * ZH_SCALE[m.group(2)] if m.group(2) else v
        if not any(abs(h - x) <= 1e-9 + 0.005 * abs(x) for h in have for x in (v, scaled)):
            out.add(m.group(1))
    return out


def check(answer: dict, paper: dict, allowed: dict) -> list:
    """Problems with one answer; empty means it is kept."""
    problems = []
    tz = (answer.get("tz") or "").strip()
    if not tz or not CJK.search(tz):
        problems.append("tz has no Chinese")
    if paper["need"] == "tz":
        return problems
    tl = (answer.get("tl") or "").strip()
    if not (20 <= len(tl) <= 140):
        problems.append(f"tl length {len(tl)}")
    if any(b in tl for b in BANNED):
        problems.append("tl talks about the abstract")
    extra = invented(tl, paper["abstract"] + " " + paper["title"])
    if extra:
        problems.append("numbers not in the abstract: " + ", ".join(sorted(extra)))
    tt, m = answer.get("tt") or [], answer.get("m") or []
    if not tt or set(tt) - set(allowed["task_types"]):
        problems.append("bad tt")
    if not m or set(m) - set(allowed["methods"]):
        problems.append("bad m")
    return problems


def usable(abstract: str) -> bool:
    """False for an empty or too short text, or a citation line (authors, then "Proceedings of ...")
    that some sources return in place of the abstract."""
    a = (abstract or "").strip()
    if len(a) < 150:
        return False
    return not re.search(r"\bProceedings of the\b", a[:600]) or len(a) > 900


def papers() -> list:
    rows = load(CONF, {"rows": []})["rows"]
    sources = load(SOURCES, {})
    out = []
    for r in rows:
        ab = (sources.get(r["id"]) or {}).get("abstract") or ""
        ab = ab if usable(ab) else ""
        need = "full" if ab and not r.get("radar") else "tz"
        out.append({"id": r["id"], "title": r["t"], "abstract": ab[:3000] if need == "full" else "", "need": need,
                    "fetched": r["id"] in sources})
    return out


def export(directory: Path, batch: int, fetched_only: bool = True) -> int:
    done = load(DESCRIBE, {})
    exported = set()
    for f in directory.glob("batch_*.json"):
        exported |= {p["id"] for p in json.loads(f.read_text(encoding="utf-8"))}
    todo = [{k: v for k, v in p.items() if k != "fetched"} for p in papers()
            if p["id"] not in done and p["id"] not in exported and (p["fetched"] or not fetched_only)]
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "tags.json").write_text(json.dumps(tags(), ensure_ascii=False), encoding="utf-8")
    start = len(list(directory.glob("batch_*.json")))
    for i in range(0, len(todo), batch):
        (directory / f"batch_{start + i // batch + 1:03d}.json").write_text(
            json.dumps(todo[i:i + batch], ensure_ascii=False, indent=1), encoding="utf-8")
    return len(todo)


def import_(directory: Path, by: str) -> tuple:
    t = tags()
    allowed = {k: [x[0] for x in v] for k, v in t.items()}
    by_id = {p["id"]: p for p in papers()}
    done = load(DESCRIBE, {})
    kept, rejected = 0, []
    for f in sorted(directory.glob("answer_*.json")):
        for a in json.loads(f.read_text(encoding="utf-8")).get("answers", []):
            p = by_id.get(a.get("id"))
            if not p:
                continue
            problems = check(a, p, allowed)
            if problems:
                rejected.append({"id": p["id"], "problems": problems, "answer": a})
                continue
            entry = {"tz": a["tz"].strip(), "by": by, "date": dt.date.today().isoformat()}
            if p["need"] == "full":
                entry.update(tl=a["tl"].strip(), tt=list(a["tt"])[:2], m=list(a["m"])[:2])
            done[p["id"]] = entry
            kept += 1
    rejected_ids = {r["id"] for r in rejected}
    rejected = [r for r in rejected if r["id"] not in done] if rejected_ids else rejected
    DESCRIBE.parent.mkdir(parents=True, exist_ok=True)
    DESCRIBE.write_text(json.dumps(done, ensure_ascii=False, indent=0), encoding="utf-8")
    (directory / "rejected.json").write_text(json.dumps(rejected, ensure_ascii=False, indent=1), encoding="utf-8")
    return kept, len(rejected), len(done)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("command", choices=("export", "import"))
    ap.add_argument("dir")
    ap.add_argument("--batch", type=int, default=40)
    ap.add_argument("--by", default="claude-haiku (agent)")
    args = ap.parse_args(argv)
    if args.command == "export":
        print(f"exported {export(Path(args.dir), args.batch)} papers")
    else:
        kept, bad, total = import_(Path(args.dir), args.by)
        print(f"kept {kept}, rejected {bad}; {total} described in all")
    return 0


if __name__ == "__main__":
    sys.exit(main())
