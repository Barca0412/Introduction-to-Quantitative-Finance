"""Enrich radar papers without the LLM API: batches another model answers, checked by the same rules.

For one-off history (papers the daily run never saw), answered by agents in a Claude Code
session instead of the API key. DIR is a working folder outside the repository.

    python -m scripts.arxiv_radar.agent_batches fetch DIR --ids FILE      # arXiv records -> DIR/papers.json
    python -m scripts.arxiv_radar.agent_batches export DIR [--batch 25] [--note TEXT]   # DIR/batch_NNN.json
    python -m scripts.arxiv_radar.agent_batches import DIR [--by NAME]    # DIR/answer_NNN*.json -> DIR/papers.json
    python -m scripts.arxiv_radar.agent_batches export-en DIR [--batch 30]  # shown papers: DIR/en_batch_NNN.json
    python -m scripts.arxiv_radar.agent_batches import-en DIR             # DIR/en_answer_NNN*.json
    python -m scripts.arxiv_radar.agent_batches merge DIR [--no-finish]   # -> data/papers.json + the no-LLM steps

A batch file holds the instructions and the papers; the instructions are the daily run's own
(enrich.py / enrich_en.py, built from vocab/taxonomy.yaml), so both are judged the same way.
An answer file is {"answers": [{"id": ..., "title": ..., <the fields>}, ...]}. --note adds one
explicit sentence on top of the instructions (kept in the batch file as "note"), for a model that
reads a rule differently from the daily one; the instructions themselves are never edited.

import keeps an answer only when
  - its title is the title of the paper with that id (answers written for another row are refused),
  - enrich.validate / enrich_en.validate accept it (the checks the API answers go through),
  - the numbers in its summary appear in the title, abstract or comment, and it does not talk about a
    missing abstract.
A refused paper stays to do: the next export writes it again with the reason.

merge adds the finished papers to data/papers.json (run `npm run arxiv:restore` first), then runs
the rest of the daily pipeline on them (keywords, institutions, venues, stats): no LLM call. It
refuses to run with LLM_API_KEY set, so nothing is sent to the API by accident. Embeddings, export
and upload stay separate steps.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

from . import enrich, enrich_en
from .enrich import EnrichError
from .utils import normalize_arxiv_id

STORE = "papers.json"
# What the model reads of a paper: the same lines enrich.build_messages sends.
PAPER_FIELDS = ("title", "abstract", "categories", "comment", "journal_ref")

ANSWER_ZH = (
    'Write {answer} as {{"answers": [...]}}: one JSON object per paper, in the order of "papers". '
    'Each object starts with "id" and "title" copied character for character from the paper, followed by '
    'the fields that "instructions" asks for. "instructions" is written for one paper: apply it to each '
    "paper on its own, as if the others were not there. A paper with \"rejected\" was answered before and "
    "refused for that reason: fix it. Use only numbers that appear in the paper's title, abstract or "
    "comment, written as they are there. Never say that the abstract is missing or that you judged from "
    'the title. When the file has a "note", it adds to "instructions" and decides where the two differ. '
    "Write nothing but the JSON file."
)
ANSWER_EN = (
    'Write {answer} as {{"answers": [...]}}: one JSON object per paper, in the order of "papers". '
    'Each object starts with "id" and "title" copied character for character from the paper, followed by '
    'the fields that "instructions" asks for. Each paper comes with the relevance already decided. '
    "A paper with \"rejected\" was answered before and refused for that reason: fix it. Use only numbers "
    "that appear in the paper's title or abstract, written as they are there. Write nothing but the JSON file."
)

_NUMBER = re.compile(r"\d+(?:[.,]\d+)*")
_NUMBER_WORDS = {w: str(n) for n, w in enumerate(
    "zero one two three four five six seven eight nine ten eleven twelve".split())}
_NO_ABSTRACT = re.compile(r"摘要缺失|未提供摘要|没有摘要|无摘要|仅据标题|仅根据标题|仅凭标题|abstract is (?:missing|not (?:available|provided))"
                          r"|(?:based|judged) (?:only|solely) on the title", re.IGNORECASE)


# --------------------------------------------------------------------------
# Working store: DIR/papers.json
# --------------------------------------------------------------------------

def load_store(directory: Path) -> List[Dict[str, Any]]:
    path = directory / STORE
    if not path.exists():
        raise SystemExit(f"{path} does not exist: run `fetch` first")
    return json.loads(path.read_text(encoding="utf-8"))["papers"]


def save_store(directory: Path, papers: List[Dict[str, Any]]) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    tmp = directory / (STORE + ".tmp")
    tmp.write_text(json.dumps({"papers": papers}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tmp.replace(directory / STORE)


def fetch_records(ids: List[str], client: Any = None, batch: int = 100) -> List[Dict[str, Any]]:
    """Full arXiv records (authors, comment, links) for the ids, 100 per request, 3 s apart."""
    import arxiv

    from .utils import build_paper_record

    client = client or arxiv.Client(page_size=100, delay_seconds=3.0, num_retries=5)
    out: Dict[str, Dict[str, Any]] = {}
    for start in range(0, len(ids), batch):
        chunk = ids[start:start + batch]
        for result in client.results(arxiv.Search(id_list=chunk, max_results=len(chunk))):
            record = build_paper_record(result)
            out[normalize_arxiv_id(str(record["id"]))] = record
        print(f"fetched {min(start + batch, len(ids))} of {len(ids)}", flush=True)
    return [out[i] for i in ids if i in out]


# --------------------------------------------------------------------------
# Batches
# --------------------------------------------------------------------------

def _next_number(directory: Path, prefix: str) -> int:
    found = [int(m.group(1)) for p in directory.glob(f"{prefix}_*.json") if (m := re.search(r"_(\d+)\.json$", p.name))]
    return max(found, default=0) + 1


def _write_batches(directory: Path, prefix: str, answer_prefix: str, role: str, how: str, instructions: str,
                   rows: List[Dict[str, Any]], size: int, note: str = "") -> int:
    directory.mkdir(parents=True, exist_ok=True)
    first = _next_number(directory, prefix)
    count = 0
    for start in range(0, len(rows), size):
        number = first + count
        count += 1
        (directory / f"{prefix}_{number:03d}.json").write_text(json.dumps({
            "role": role,
            "how_to_answer": how.format(answer=f"{answer_prefix}_{number:03d}.json"),
            "instructions": instructions,
            **({"note": note} if note else {}),
            "papers": rows[start:start + size],
        }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return count


def _row(paper: Dict[str, Any], fields: Iterable[str]) -> Dict[str, Any]:
    row = {"id": paper["id"], **{k: paper[k] for k in fields if paper.get(k) not in (None, "", [])}}
    if paper.get("_rejected"):
        row["rejected"] = paper["_rejected"]
    return row


def export_batches(papers: List[Dict[str, Any]], directory: Path, size: int = 25, note: str = "") -> Tuple[int, int]:
    """Chinese stage (enrich.py): the papers without a current enrichment. Returns (papers, batches)."""
    todo = [p for p in papers if enrich.needs_enrich(p) and p.get("title") and p.get("abstract")]
    rows = [_row(p, PAPER_FIELDS) for p in todo]
    return len(rows), _write_batches(directory, "batch", "answer", enrich._SYSTEM, ANSWER_ZH, enrich._instructions(), rows, size,
                                     note.strip())


def export_en_batches(papers: List[Dict[str, Any]], directory: Path, size: int = 30) -> Tuple[int, int]:
    """English stage (enrich_en.py): shown papers without current English. Returns (papers, batches)."""
    levels = enrich.taxonomy()["relevance"]
    rows = []
    for p in papers:
        if not enrich_en.needs_enrich_en(p):
            continue
        level = levels.get(p.get("relevance"), {})
        row = _row(p, ("title", "abstract"))
        # The line enrich_en.build_messages gives the model about the score.
        row["relevance"] = f"{p.get('relevance')} - {level.get('label_en', '')}: {level.get('en', '')}"
        if p.get("_rejected_en"):
            row["rejected"] = p["_rejected_en"]
        rows.append(row)
    return len(rows), _write_batches(directory, "en_batch", "en_answer", enrich_en._SYSTEM, ANSWER_EN,
                                     enrich_en._INSTRUCTIONS, rows, size)


# --------------------------------------------------------------------------
# Answers
# --------------------------------------------------------------------------

def _bare(title: Any) -> str:
    return re.sub(r"\s+", " ", str(title or "")).strip().casefold()


def _numbers(text: str) -> List[str]:
    return [n.replace(",", "") for n in _NUMBER.findall(text or "")]


def _strings(value: Any) -> List[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [s for v in value.values() for s in _strings(v)]
    return []


def extra_numbers(written: Iterable[Any], source: str) -> List[str]:
    """Numbers in the written text that the source does not have (digits, or one..twelve as words)."""
    allowed = set(_numbers(source)) | {n for w, n in _NUMBER_WORDS.items() if re.search(rf"\b{w}\b", source, re.IGNORECASE)}
    found = {n for value in written for s in _strings(value) for n in _numbers(s)}
    return sorted(found - allowed)


def _answers(directory: Path, prefix: str) -> Iterable[Tuple[str, Any]]:
    """(file name, answer) for every answer file; a file that is not JSON gives one (name, None)."""
    for path in sorted(directory.glob(f"{prefix}_*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            rows = data.get("answers") if isinstance(data, dict) else data
        except (ValueError, AttributeError):
            rows = None
        if not isinstance(rows, list):
            yield path.name, None
            continue
        for raw in rows:
            yield path.name, raw


def _check_text(raw: Dict[str, Any], paper: Dict[str, Any], written: List[Any], source: str, reason: Any = None) -> None:
    """``written`` is the summary (numbers are checked); ``reason`` explains the score and may name it."""
    if _bare(raw.get("title")) != _bare(paper.get("title")):
        raise EnrichError("the title is not this paper's title: the answer was written for another row")
    text = " ".join(s for value in [*written, reason] for s in _strings(value))
    if _NO_ABSTRACT.search(text):
        raise EnrichError("say what the paper does, not that the abstract is missing")
    extra = extra_numbers(written, source)
    if extra:
        raise EnrichError(f"numbers not in the title, abstract or comment: {', '.join(extra)}")


def finish_answer(paper: Dict[str, Any], raw: Dict[str, Any]) -> Dict[str, Any]:
    """Validate one Chinese-stage answer and write it into the paper: the steps of
    llm_processor.process_paper after the model has replied."""
    from .llm_processor import validate_tags_for_paper

    result, warnings = enrich.validate(raw, paper)
    result["tags"] = validate_tags_for_paper(paper, result["tags"])
    if result["relevance"] >= 2 and "ai-finance" not in result["tags"]:
        result["tags"] = ["ai-finance"] + result["tags"][:2]
    return enrich.apply_result(paper, result, warnings)


def import_answers(papers: List[Dict[str, Any]], directory: Path, by: str = "agent") -> Dict[str, Any]:
    """Chinese-stage answers in DIR/answer_*.json -> the papers (in place)."""
    by_id = {normalize_arxiv_id(str(p["id"])): p for p in papers}
    got: Dict[str, Any] = {"kept": 0, "rejected": 0, "unknown": 0, "bad_files": [], "reasons": {}}
    for name, raw in _answers(directory, "answer"):
        if raw is None:
            got["bad_files"].append(name)
            continue
        paper = by_id.get(normalize_arxiv_id(str((raw or {}).get("id", "")))) if isinstance(raw, dict) else None
        if paper is None:
            got["unknown"] += 1
            continue
        if not enrich.needs_enrich(paper):
            continue  # already kept, on an earlier import or from another file
        try:
            source = f"{paper.get('title', '')} {paper.get('abstract', '')} {paper.get('comment', '')} {paper.get('journal_ref', '')}"
            _check_text(raw, paper, [raw.get("tldr_zh"), raw.get("points_zh")], source, raw.get("relevance_reason_zh"))
            finish_answer(paper, raw)
        except EnrichError as exc:
            paper["_rejected"] = str(exc)[:300]
            got["reasons"][paper["id"]] = paper["_rejected"]
            continue
        paper.pop("_rejected", None)
        got["reasons"].pop(paper["id"], None)
        paper["_by"] = by
        got["kept"] += 1
    got["rejected"] = len(got["reasons"])
    return got


def import_en_answers(papers: List[Dict[str, Any]], directory: Path) -> Dict[str, Any]:
    """English-stage answers in DIR/en_answer_*.json -> the papers (in place)."""
    by_id = {normalize_arxiv_id(str(p["id"])): p for p in papers}
    got: Dict[str, Any] = {"kept": 0, "rejected": 0, "unknown": 0, "bad_files": [], "reasons": {}}
    for name, raw in _answers(directory, "en_answer"):
        if raw is None:
            got["bad_files"].append(name)
            continue
        paper = by_id.get(normalize_arxiv_id(str((raw or {}).get("id", "")))) if isinstance(raw, dict) else None
        if paper is None:
            got["unknown"] += 1
            continue
        if not enrich_en.needs_enrich_en(paper):
            continue
        try:
            source = f"{paper.get('title', '')} {paper.get('abstract', '')}"
            _check_text(raw, paper, [raw.get("tldr_en"), raw.get("points_en")], source, raw.get("relevance_reason_en"))
            result, warnings = enrich_en.validate(raw)
        except EnrichError as exc:
            paper["_rejected_en"] = str(exc)[:300]
            got["reasons"][paper["id"]] = paper["_rejected_en"]
            continue
        enrich_en.apply_result(paper, result, warnings)
        paper.pop("_rejected_en", None)
        got["reasons"].pop(paper["id"], None)
        got["kept"] += 1
    got["rejected"] = len(got["reasons"])
    return got


# --------------------------------------------------------------------------
# Into the history
# --------------------------------------------------------------------------

def finished(papers: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Papers with a current enrichment, without the working keys (_by, _rejected ...)."""
    return [{k: v for k, v in p.items() if not k.startswith("_")} for p in papers if not enrich.needs_enrich(p)]


def merge(papers: List[Dict[str, Any]], finish: bool = True) -> Dict[str, int]:
    from .config import LLM_API_KEY
    from .storage import load_papers, merge_papers, save_papers

    if finish and LLM_API_KEY:
        raise SystemExit("LLM_API_KEY is set: unset it (and move .env aside) so the finishing steps cannot call the API.")
    done = finished(papers)
    existing = load_papers()
    before = len(existing.get("papers", []))
    if not before:
        raise SystemExit("data/papers.json is empty: run `npm run arxiv:restore` first.")
    merged = merge_papers(existing, done)
    save_papers(merged)
    report = {"finished": len(done), "before": before, "after": merged["total_count"]}
    if finish and done:
        from .fetch_papers import run_pipeline

        # Stored with a current enrichment, so the pipeline skips its LLM step and runs
        # keywords, institutions, venues, saving and stats on the merged history.
        result = asyncio.run(run_pipeline(fetched=done))
        report["after"] = (result or {}).get("total_papers", report["after"])
    return report


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("fetch", "export", "import", "export-en", "import-en", "merge"))
    parser.add_argument("directory", type=Path)
    parser.add_argument("--ids", type=Path, help="fetch: a file with one arXiv id per line (or JSON lines with an id)")
    parser.add_argument("--batch", type=int, default=0, help="papers per batch file (25; 30 for export-en)")
    parser.add_argument("--by", default="agent", help="import: who answered, kept in the working store")
    parser.add_argument("--note", default="", help="export: one sentence added on top of the instructions")
    parser.add_argument("--no-finish", action="store_true", help="merge: only add to data/papers.json")
    args = parser.parse_args(argv)
    directory: Path = args.directory

    if args.command == "fetch":
        if not args.ids:
            raise SystemExit("fetch needs --ids FILE")
        lines = [line.strip() for line in args.ids.read_text(encoding="utf-8").splitlines() if line.strip()]
        ids = list(dict.fromkeys(normalize_arxiv_id(json.loads(line)["id"] if line.startswith("{") else line) for line in lines))
        have = {normalize_arxiv_id(str(p["id"])): p for p in (load_store(directory) if (directory / STORE).exists() else [])}
        records = fetch_records([i for i in ids if i not in have])
        papers = list(have.values()) + records
        save_store(directory, papers)
        missing = sorted(set(ids) - {normalize_arxiv_id(str(p["id"])) for p in papers})
        print(f"{len(papers)} papers in {directory / STORE}; not found on arXiv: {len(missing)} {missing[:20]}")
        return 0

    papers = load_store(directory)
    if args.command == "export":
        n, batches = export_batches(papers, directory, args.batch or 25, args.note)
        print(f"{n} papers in {batches} new batches -> {directory}")
    elif args.command == "export-en":
        n, batches = export_en_batches(papers, directory, args.batch or 30)
        print(f"{n} papers in {batches} new English batches -> {directory}")
    elif args.command in ("import", "import-en"):
        got = import_answers(papers, directory, args.by) if args.command == "import" else import_en_answers(papers, directory)
        save_store(directory, papers)
        left = sum(1 for p in papers if (enrich.needs_enrich(p) if args.command == "import" else enrich_en.needs_enrich_en(p)))
        print(f"imported: {got['kept']} kept, {got['rejected']} rejected, {got['unknown']} unknown ids, "
              f"{len(got['bad_files'])} unreadable files {got['bad_files']}; {left} still to do")
        for pid, reason in list(got["reasons"].items())[:30]:
            print(f"  rejected {pid}: {reason}")
    else:
        report = merge(papers, finish=not args.no_finish)
        print(f"merged {report['finished']} finished papers: {report['before']} -> {report['after']} in the history")
    return 0


if __name__ == "__main__":
    sys.exit(main())
