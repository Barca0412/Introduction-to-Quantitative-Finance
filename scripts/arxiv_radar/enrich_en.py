"""English summaries for the site's English pages (decided 2026-11-30).

One LLM call per paper writes, straight from the English title and abstract:
  tldr_en              one sentence
  points_en            problem / method / result / limitation, 1-2 sentences each,
                       "Not stated in the abstract" where the abstract says nothing
  relevance_reason_en  one sentence on why the paper got its relevance score

Only papers the site shows are done (site_filter.site_visible), so this runs after the
Chinese enrichment (enrich.py), which decides relevance and methods. The relevance score
is given to the model, and the answer remembers the score it explained: when a later
Chinese enrichment changes the score, the English is written again.

State on each paper (kept apart from the Chinese stage, whose version is not touched):
  stage_versions.enrich_en   ENRICH_EN_VERSION after a successful answer
  en_state                   {relevance, attempts, version, error, warnings}

The HTTP call and its retries are llm_processor.LLMClient; a refused key or an empty
balance (FatalLLMError) stops the batch and raises LLMBudgetExhausted, as for the
Chinese stage. Papers not reached keep no failure count.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
from typing import Any, Dict, Iterable, List, Optional, Tuple

from . import enrich
from .enrich import EnrichError, extract_json
from .site_filter import site_visible

logger = logging.getLogger(__name__)

# Bump when the prompt or the validation rules change: every shown paper is redone,
# at most ENRICH_EN_LIMIT per run.
ENRICH_EN_VERSION = "en-v1"
MAX_ENRICH_EN_ATTEMPTS = 3
# How many papers one pipeline run may send (the backlog is cleared over a few days).
ENRICH_EN_LIMIT = max(0, int(os.getenv("RADAR_ENRICH_EN_LIMIT", "150") or 0))
VALIDATION_RETRIES = 2

NOT_STATED = "Not stated in the abstract"
POINT_KEYS = ("problem", "method", "result", "limitation")

_CJK = re.compile(r"[　-〿㐀-䶿一-鿿＀-￯]")
_NOT_STATED = re.compile(r"^\s*(not (stated|mentioned|specified|reported|discussed)( in the abstract)?|n/?a|none)\.?\s*$",
                         re.IGNORECASE)


# --------------------------------------------------------------------------
# Prompt
# --------------------------------------------------------------------------

_SYSTEM = (
    "You write short English summaries of research papers for practitioners and students "
    "who follow AI x finance research. State only what the title and abstract support. "
    "Answer with one JSON object only."
)

_INSTRUCTIONS = f"""Return this JSON object:
{{
  "tldr_en": "...",
  "points_en": {{"problem": "...", "method": "...", "result": "...", "limitation": "..."}},
  "relevance_reason_en": "..."
}}

WRITING (plain English, no marketing words such as "novel", "groundbreaking" or "state-of-the-art"):
  - tldr_en: ONE sentence, 15-40 words, saying what was done and what was found. Do not start
    with "This paper", "The paper", "The authors" or "We".
  - points_en: 1-2 sentences each.
      problem: the question or gap the paper addresses;
      method: what the authors built or did;
      result: what they found, with the abstract's numbers when it gives them;
      limitation: a limitation the abstract itself admits.
    When the abstract does not say, write exactly "{NOT_STATED}". Do not guess limitations.
  - relevance_reason_en: one short sentence explaining the given relevance score in terms of
    this paper (what makes it core / mainly finance / incidental).
  - Keep the paper's own names for models and datasets; spell out other abbreviations once.
"""


def build_messages(paper: Dict[str, Any], error_hint: Optional[str] = None) -> List[Dict[str, str]]:
    relevance = paper.get("relevance")
    level = enrich.taxonomy()["relevance"].get(relevance, {})
    parts = [
        f"Title: {paper.get('title', '')}",
        f"Abstract: {paper.get('abstract', '')}",
        f"Relevance to AI x finance (already decided): {relevance} - {level.get('label_en', '')}: {level.get('en', '')}",
    ]
    user = "\n".join(parts) + "\n\n" + _INSTRUCTIONS
    if error_hint:
        user += f"\n\nYour previous answer was rejected: {error_hint}. Fix it and answer again."
    return [{"role": "system", "content": _SYSTEM}, {"role": "user", "content": user}]


# --------------------------------------------------------------------------
# Validation and state
# --------------------------------------------------------------------------

def _text(value: Any) -> str:
    return re.sub(r"\s+", " ", value).strip() if isinstance(value, str) else ""


def _english(field: str, text: str) -> str:
    if _CJK.search(text):
        raise EnrichError(f"{field} must be written in English, it contains Chinese characters")
    return text


def validate(raw: Dict[str, Any]) -> Tuple[Dict[str, Any], List[str]]:
    """Check and clean one answer. Raises EnrichError for answers that must be retried;
    returns (result, warnings) where warnings list the soft fixes that were applied."""
    warnings: List[str] = []

    tldr = _english("tldr_en", _text(raw.get("tldr_en")))
    if not tldr:
        raise EnrichError("tldr_en is empty")
    words = len(tldr.split())
    if not 8 <= words <= 60:
        warnings.append(f"tldr_en: {words} words")

    points_raw = raw.get("points_en") if isinstance(raw.get("points_en"), dict) else {}
    if not points_raw:
        warnings.append("points_en: missing")
    points: Dict[str, str] = {}
    for key in POINT_KEYS:
        text = _english(f"points_en.{key}", _text(points_raw.get(key)))
        points[key] = NOT_STATED if not text or _NOT_STATED.match(text) else text

    reason = _english("relevance_reason_en", _text(raw.get("relevance_reason_en")))
    if not reason:
        warnings.append("relevance_reason_en: empty")

    return {"tldr_en": tldr, "points_en": points, "relevance_reason_en": reason}, warnings


def _state(paper: Dict[str, Any]) -> Dict[str, Any]:
    return dict(paper.get("en_state") or {})


def apply_result(paper: Dict[str, Any], result: Dict[str, Any], warnings: List[str]) -> Dict[str, Any]:
    paper.update(result)
    paper["stage_versions"] = {**(paper.get("stage_versions") or {}), "enrich_en": ENRICH_EN_VERSION}
    paper["en_state"] = {"relevance": paper.get("relevance"), "attempts": 0, "version": ENRICH_EN_VERSION,
                         "error": "", "warnings": warnings}
    return paper


def record_failure(paper: Dict[str, Any], error: str) -> Dict[str, Any]:
    """Keep the old English (if any); count the failed attempt for this version."""
    state = _state(paper)
    if state.get("version") != ENRICH_EN_VERSION:
        state = {**state, "attempts": 0, "version": ENRICH_EN_VERSION}
    state["attempts"] = int(state.get("attempts", 0) or 0) + 1
    state["error"] = error[:300]
    paper["en_state"] = state
    return paper


def is_current(paper: Dict[str, Any]) -> bool:
    """English of the current version, written for the paper's current relevance score."""
    return ((paper.get("stage_versions") or {}).get("enrich_en") == ENRICH_EN_VERSION
            and bool(paper.get("tldr_en"))
            and _state(paper).get("relevance") == paper.get("relevance"))


def needs_enrich_en(paper: Dict[str, Any]) -> bool:
    """Shown on the site, has an abstract, no current English, not failed too often."""
    if not site_visible(paper) or not paper.get("title") or not paper.get("abstract"):
        return False
    if is_current(paper):
        return False
    state = _state(paper)
    if state.get("version") == ENRICH_EN_VERSION and state.get("error"):
        return int(state.get("attempts", 0) or 0) < MAX_ENRICH_EN_ATTEMPTS
    return True


def select(papers: Iterable[Dict[str, Any]], limit: int) -> List[Dict[str, Any]]:
    """Papers to do this run: newest first, so the site's recent window is covered first."""
    todo = [p for p in papers if needs_enrich_en(p)]
    todo.sort(key=lambda p: (str(p.get("published_date", "")), str(p.get("id", ""))), reverse=True)
    return todo[:limit]


# --------------------------------------------------------------------------
# LLM calls
# --------------------------------------------------------------------------

async def process_paper(paper: Dict[str, Any], client: Any) -> Dict[str, Any]:
    """One paper: ask, validate, re-ask with the reason (VALIDATION_RETRIES times)."""
    from .llm_processor import FatalLLMError

    error_hint: Optional[str] = None
    for _ in range(VALIDATION_RETRIES + 1):
        try:
            response_text = await client.call_llm(build_messages(paper, error_hint))
            result, warnings = validate(extract_json(response_text))
        except EnrichError as exc:
            error_hint = str(exc)
            continue
        except FatalLLMError:
            raise  # not this paper's fault: the batch stops, nothing is counted
        except Exception as exc:  # HTTP errors after call_llm's own retries
            logger.error("English summary failed for %s: %s: %r", paper.get("id", "unknown"), type(exc).__name__, exc)
            error_hint = f"{type(exc).__name__}: {exc}"
            break
        return apply_result(paper, result, warnings)
    logger.error("English summary failed for %s: %s", paper.get("id", "unknown"), error_hint)
    return record_failure(paper, error_hint or "unknown error")


async def process_batch(papers: List[Dict[str, Any]], client: Any, concurrency: int) -> List[Dict[str, Any]]:
    """Process papers in place with a fixed pool of workers; returns the finished ones.

    On a FatalLLMError no new call is started and LLMBudgetExhausted is raised with the
    papers finished before the stop.
    """
    from .llm_processor import FatalLLMError, LLMBudgetExhausted

    queue: "asyncio.Queue[Dict[str, Any]]" = asyncio.Queue()
    for paper in papers:
        queue.put_nowait(paper)
    fatal: List[str] = []
    finished: List[Dict[str, Any]] = []

    async def worker() -> None:
        while not fatal and not queue.empty():
            paper = queue.get_nowait()
            try:
                await process_paper(paper, client)
            except FatalLLMError as exc:
                if not fatal:
                    fatal.append(str(exc))
                    logger.error("Stopping the English summaries: %s", exc)
                return
            finished.append(paper)

    await asyncio.gather(*(worker() for _ in range(max(1, concurrency))))
    if fatal:
        raise LLMBudgetExhausted(fatal[0], finished)
    return finished


async def backfill(papers: List[Dict[str, Any]], limit: int, api_key: Optional[str] = None,
                   concurrency: Optional[int] = None, client: Any = None) -> Dict[str, Any]:
    """Write English for up to ``limit`` shown papers that lack it, in place.

    Returns a report: candidates (all papers that still need English before this run),
    attempted, succeeded, failed, left (still to do after this run), stopped (the API
    refused requests), failed_ids.
    """
    from .config import LLM_API_KEY, MAX_CONCURRENT
    from .llm_processor import LLMBudgetExhausted, LLMClient

    pending = [p for p in papers if needs_enrich_en(p)]
    report: Dict[str, Any] = {"version": ENRICH_EN_VERSION, "limit": limit, "candidates": len(pending),
                              "attempted": 0, "succeeded": 0, "failed": 0, "left": len(pending),
                              "stopped": "", "failed_ids": [], "skipped": ""}
    key = LLM_API_KEY if api_key is None else api_key
    if not pending or limit <= 0:
        return report
    if not key and client is None:
        report["skipped"] = "LLM_API_KEY is not configured"
        return report

    todo = select(pending, limit)
    concurrency = concurrency or MAX_CONCURRENT
    finished: List[Dict[str, Any]]
    try:
        if client is not None:
            finished = await process_batch(todo, client, concurrency)
        else:
            async with LLMClient(key, concurrency) as llm:
                finished = await process_batch(todo, llm, concurrency)
    except LLMBudgetExhausted as exc:
        finished = exc.papers
        report["stopped"] = str(exc)[:300]
    done = [p for p in finished if is_current(p)]
    failed = [p for p in finished if not is_current(p)]
    report.update(attempted=len(finished), succeeded=len(done), failed=len(failed),
                  left=sum(1 for p in papers if needs_enrich_en(p)),
                  failed_ids=[str(p.get("id")) for p in failed])
    return report
