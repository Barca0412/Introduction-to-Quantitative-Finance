"""Ask one model the site's own questions, to compare models on the same items.

    ARK_API_KEY=... python -m scripts.arxiv_radar.model_compare --run coze --out data/model-compare [--pilot]

Four jobs, each with the prompt and the checks the site uses:
  classify  enrich.py on the 46 hand-labelled papers (twice) and 40 recent papers
  english   enrich_en.py on the same 40 recent papers
  news      scripts/news/enrich.py on 60 news items (data/news/items.json, restored from the release)
  study     study.py on the full text of 12 papers (downloaded to --text-dir, never put in --out)

The items are fixed in tests/fixtures/model_compare.json. Every request goes to Volcengine Ark, with
no second upstream. Writes <out>/<run>.jsonl (one line per item: answer, tries, errors, tokens,
seconds) and <out>/<run>-summary.json. Nothing is stored in the radar's data or published.
"""

from __future__ import annotations

import argparse
import asyncio
import contextvars
import hashlib
import json
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import aiohttp

from . import enrich, enrich_en, enrich_trial, fulltext, study
from .config import ARK_BEIJING_URL, LLMUpstream
from .llm_processor import (
    FatalLLMError, LLMClient, UpstreamServerError, is_fatal_response, refusal_reason, rejects_json_mode,
    validate_tags_for_paper,
)

FIXTURE = Path(__file__).resolve().parent / "tests" / "fixtures" / "model_compare.json"
JOBS = ("classify", "english", "news", "study")
OFF = {"thinking": {"type": "disabled"}}
DEEPSEEK, COZE = "deepseek-v4-1-flash-261214", "coze-2-2-turbo-261215"
# Yuan per million tokens: input, cached input, output (Ark's price page, 2026-12-28).
# DeepSeek is priced at peak hours; off-peak is half.
PRICES = {DEEPSEEK: (2.0, 0.04, 8.0), COZE: (3.0, 0.15, 15.0)}


@dataclass(frozen=True)
class Run:
    model: str
    extra: Dict[str, Any]


RUNS = {
    "deepseek": Run(DEEPSEEK, OFF),
    "coze": Run(COZE, OFF),
    "coze-thinking": Run(COZE, {}),   # the model's default
}
# Tries per item, as in production (study has no production loop: its batches are asked up to three times).
TRIES = {"classify": 3, "english": 3, "news": 2, "study": 3}
WORKERS = {"classify": 8, "english": 8, "news": 4, "study": 4}
TIMEOUT = {"classify": 600, "english": 600, "news": 600, "study": 1500}
# Long answers need room; the other jobs keep the endpoint's default, as in production.
MAX_TOKENS = {"study": 32768}
# A model activated minutes ago is refused by some of Ark's nodes and served by others: wait and ask again.
NOT_OPEN_WAITS, NOT_OPEN_SECONDS = 15, 20.0

_calls: "contextvars.ContextVar[List[Dict[str, Any]]]" = contextvars.ContextVar("calls")
_job: "contextvars.ContextVar[str]" = contextvars.ContextVar("job")


def cost(model: str, usage: Dict[str, Any]) -> float:
    price_in, price_cached, price_out = PRICES[model]
    cached = (usage.get("prompt_tokens_details") or {}).get("cached_tokens") or 0
    fresh = (usage.get("prompt_tokens") or 0) - cached
    return (fresh * price_in + cached * price_cached + (usage.get("completion_tokens") or 0) * price_out) / 1e6


class MeteredClient(LLMClient):
    """LLMClient that notes tokens, seconds and the finish reason of every request, and stops at a budget."""

    def __init__(self, upstream: LLMUpstream, max_concurrent: int, budget: float):
        super().__init__(upstream.api_key, max_concurrent, upstreams=[upstream])
        self.budget, self.spent = budget, 0.0

    async def _post(self, upstream: LLMUpstream, messages: List[Dict[str, str]]) -> str:
        for _ in range(NOT_OPEN_WAITS):
            try:
                return await self._ask(upstream, messages)
            except (FatalLLMError, UpstreamServerError) as exc:
                # Neither reached the model: not activated on that node yet, or no connection from this machine.
                if "ModelNotOpen" not in str(exc) and not isinstance(exc.__cause__, aiohttp.ClientConnectorError):
                    raise
                _calls.get()[-1]["not_reached"] = True
                await asyncio.sleep(NOT_OPEN_SECONDS)
        return await self._ask(upstream, messages)

    async def _ask(self, upstream: LLMUpstream, messages: List[Dict[str, str]]) -> str:
        job = _job.get()
        payload: Dict[str, Any] = {"model": upstream.model, "messages": messages, "temperature": 0.1, **upstream.thinking_off}
        if job in MAX_TOKENS:
            payload["max_tokens"] = MAX_TOKENS[job]
        json_mode = upstream.name not in self._no_json_mode
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        headers = {"Authorization": f"Bearer {upstream.api_key}", "Content-Type": "application/json"}
        async with self.semaphore:
            if self.spent >= self.budget:
                raise FatalLLMError(f"budget of {self.budget} yuan used up", "测试预算用完")
            start = time.monotonic()
            call: Dict[str, Any] = {"json_mode": json_mode}
            _calls.get().append(call)
            try:
                async with self.session.post(upstream.api_url, headers=headers, json=payload,
                                             timeout=aiohttp.ClientTimeout(total=TIMEOUT[job])) as response:
                    status, body = response.status, await response.text()
                    if status != 200:   # Ark names the account in its errors; the run's log is public
                        body = re.sub(r"account \d+", "account ***", body)
            except (aiohttp.ClientError, asyncio.TimeoutError) as exc:
                call.update(seconds=round(time.monotonic() - start, 2), error=f"{type(exc).__name__}: {exc}"[:200])
                raise UpstreamServerError(call["error"]) from exc
            call["seconds"] = round(time.monotonic() - start, 2)
            if status == 200:
                data = json.loads(body)
                usage, choice = data.get("usage") or {}, data["choices"][0]
                yuan = cost(upstream.model, usage)
                self.spent += yuan
                call.update(model=data.get("model"), finish=choice.get("finish_reason"), usage=usage, yuan=round(yuan, 6))
                return choice["message"].get("content") or ""
        call.update(status=status, error=body[:300])
        if is_fatal_response(status, body):
            raise FatalLLMError(f"API error {status}: {body[:300]}", refusal_reason(status, body))
        if json_mode and rejects_json_mode(status, body):
            self._no_json_mode.add(upstream.name)
            return await self._ask(upstream, messages)
        if status >= 500:
            raise UpstreamServerError(f"API error {status}: {body[:300]}")
        raise RuntimeError(f"API error {status}: {body[:300]}")


# --------------------------------------------------------------------------
# The four jobs: (messages for a hint, check of a reply)
# --------------------------------------------------------------------------

def _classify(paper: Dict[str, Any]) -> Tuple[Callable, Callable]:
    def check(reply: str) -> Tuple[Dict[str, Any], List[str]]:
        result, warnings = enrich.validate(enrich.extract_json(reply), paper)
        result["tags"] = validate_tags_for_paper(paper, result["tags"])
        return result, warnings
    return lambda hint: enrich.build_messages(paper, hint), check


def _english(paper: Dict[str, Any]) -> Tuple[Callable, Callable]:
    scored = {**paper, "relevance": paper["relevance_before"]}
    return lambda hint: enrich_en.build_messages(scored, hint), lambda reply: enrich_en.validate(enrich.extract_json(reply))


def _news(item: Dict[str, Any]) -> Tuple[Callable, Callable]:
    from scripts.news import enrich as news

    def messages(hint: Optional[str]) -> List[Dict[str, str]]:
        tail = f"\n\nYour previous answer was rejected: {hint}. Fix it." if hint else ""
        return [{"role": "system", "content": news.SYSTEM}, {"role": "user", "content": news.prompt(item) + tail}]
    return messages, lambda reply: news.validate(news.parse_answer(reply), item)


def _study(meta: Dict[str, Any], doc: Dict[str, Any]) -> Tuple[Callable, Callable]:
    from scripts.journals.study import fix_escapes
    last = {"reply": ""}

    def messages(hint: Optional[str]) -> List[Dict[str, str]]:
        user = (f"{study.instructions(meta['paper_type'], doc['source'])}\n\nThe paper (id {meta['id']}, title: {meta['title']}), "
                f"in full:\n\n{doc['text']}")
        out = [{"role": "system", "content": "Answer with one JSON object only."}, {"role": "user", "content": user}]
        if hint:
            out += [{"role": "assistant", "content": last["reply"]},
                    {"role": "user", "content": f"Your answer was rejected: {hint}\nFix it and return the whole JSON object again."}]
        return out

    def check(reply: str) -> Tuple[Dict[str, Any], List[str]]:
        last["reply"] = reply
        body = reply[reply.find("{"):reply.rfind("}") + 1]
        try:
            raw = json.loads(body)
        except json.JSONDecodeError:
            try:
                raw = json.loads(fix_escapes(body))
            except json.JSONDecodeError as exc:
                raise study.StudyError(f"not valid JSON ({exc})") from None
        if isinstance(raw, dict) and isinstance(raw.get("answers"), list) and raw["answers"]:
            raw = raw["answers"][0]
        return study.validate(raw, meta, doc), []
    return messages, check


async def ask(client: MeteredClient, job: str, item_id: str, rep: int, messages: Callable, check: Callable) -> Dict[str, Any]:
    """One item: ask, check, ask again with the reason. The row keeps every rejection and every request."""
    _job.set(job)
    calls: List[Dict[str, Any]] = []
    _calls.set(calls)
    row: Dict[str, Any] = {"job": job, "id": item_id, "rep": rep, "ok": False, "tries": 0, "rejections": [], "calls": calls}
    hint: Optional[str] = None
    for _ in range(TRIES[job]):
        row["tries"] += 1
        try:
            reply = await client.call_llm(messages(hint))
        except Exception as exc:  # a refused key, the budget, or an error after call_llm's own retries
            row["error"] = f"{type(exc).__name__}: {exc}"[:400]
            row["fatal"] = isinstance(exc, FatalLLMError)
            return row
        try:
            row["result"], row["warnings"] = check(reply)
        except Exception as exc:  # EnrichError and StudyError; anything else is the answer's odd shape
            hint = str(exc) if isinstance(exc, ValueError) else f"unexpected shape ({type(exc).__name__}: {exc})"
            row["rejections"].append(hint[:1500])
            row["last_reply"] = reply[:20000]
            continue
        row["ok"] = True
        row.pop("last_reply", None)
        return row
    return row


def load_news(ids: List[str]) -> Dict[str, Dict[str, Any]]:
    from scripts.news import store
    items = {i["id"]: i for i in store.load_items()}
    missing = [i for i in ids if i not in items]
    if missing:
        raise SystemExit(f"news items not in the release any more: {', '.join(missing)}")
    return {i: items[i] for i in ids}


def load_texts(papers: List[Dict[str, Any]], directory: Path) -> Dict[str, Dict[str, Any]]:
    print("full texts:", fulltext.fetch([p["id"] for p in papers], directory))
    fulltext.parse_all(directory, skip_done=True)
    return {p["id"]: doc for p in papers if (doc := fulltext.load(directory, p["id"]))}


def tasks_of(fixture: Dict[str, Any], jobs: List[str], pilot: bool, text_dir: Path) -> List[Tuple[str, str, int, Any]]:
    cut = (lambda rows: rows[:2]) if pilot else (lambda rows: rows)
    out: List[Tuple[str, str, int, Any]] = []
    if "classify" in jobs:
        reps = 1 if pilot else 2
        out += [("classify", p["id"], rep, _classify(p)) for rep in range(1, reps + 1) for p in cut(fixture["trial"])]
        out += [] if pilot else [("classify", p["id"], 1, _classify(p)) for p in fixture["recent"]]
    if "english" in jobs:
        out += [("english", p["id"], 1, _english(p)) for p in cut(fixture["recent"])]
    if "news" in jobs:
        ids = [i["id"] for i in cut(fixture["news"])]
        out += [("news", i, 1, _news(item)) for i, item in load_news(ids).items()]
    if "study" in jobs:
        papers = cut(fixture["study"])
        docs = load_texts(papers, text_dir)
        out += [("study", p["id"], 1, _study(p, docs[p["id"]]) if p["id"] in docs else None) for p in papers]
        for i, doc in docs.items():
            print("text", i, doc["source"], hashlib.sha256(doc["text"].encode()).hexdigest()[:12])
    return out


def summarise(run: str, rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    out: Dict[str, Any] = {"run": run, "model": RUNS[run].model, "jobs": {}}
    for job in JOBS:
        mine = [r for r in rows if r["job"] == job]
        if not mine:
            continue
        every = [c for r in mine for c in r["calls"]]
        calls = [c for c in every if not c.get("not_reached")]   # says nothing about the model
        good = [c for c in calls if "usage" in c]
        seconds = sorted(c["seconds"] for c in good)
        out["jobs"][job] = {
            "items": len(mine), "ok": sum(r["ok"] for r in mine),
            "first_try": sum(r["ok"] and r["tries"] == 1 for r in mine),
            "requests": len(calls), "not_reached": len(every) - len(calls), "request_errors": len(calls) - len(good),
            "prompt_tokens": sum(c["usage"].get("prompt_tokens") or 0 for c in good),
            "cached_tokens": sum((c["usage"].get("prompt_tokens_details") or {}).get("cached_tokens") or 0 for c in good),
            "completion_tokens": sum(c["usage"].get("completion_tokens") or 0 for c in good),
            "reasoning_tokens": sum((c["usage"].get("completion_tokens_details") or {}).get("reasoning_tokens") or 0 for c in good),
            "seconds_median": seconds[len(seconds) // 2] if seconds else None,
            "seconds_max": seconds[-1] if seconds else None,
            "over_90s": sum(s > 90 for s in seconds),   # production gives up on these
            "cut_off": sum(c["finish"] == "length" for c in good),
            "no_json_mode": sum(not c["json_mode"] for c in good),
            "models": sorted({str(c["model"]) for c in good}),
            "yuan": round(sum(c["yuan"] for c in good), 4),
        }
    labels = {str(x["id"]): x for x in enrich_trial.load_labels()}
    marked = [r for r in rows if r["job"] == "classify" and r["id"] in labels]
    if marked:
        held = [r for r in marked if not labels[r["id"]].get("in_prompt")]
        checks = [enrich_trial.compare(labels[r["id"]], {**r["result"], "stage_versions": {"enrich": enrich.ENRICH_VERSION}})
                  if r["ok"] else {} for r in held]
        out["labels"] = {"answers": len(held), **{d: sum(bool(c.get(d)) for c in checks) for d in enrich_trial.DIMENSIONS}}
    return out


async def run_all(run: str, tasks: List[Tuple[str, str, int, Any]], out_dir: Path, budget: float, key: str) -> List[Dict[str, Any]]:
    config = RUNS[run]
    upstream = LLMUpstream("ark", ARK_BEIJING_URL, config.model, key, config.extra)
    rows: List[Dict[str, Any]] = []
    out_dir.mkdir(parents=True, exist_ok=True)
    with open(out_dir / f"{run}.jsonl", "w", encoding="utf-8") as handle:
        async with MeteredClient(upstream, max(WORKERS.values()), budget) as client:
            for job in JOBS:   # one job after the other: the long texts come last
                queue = [t for t in tasks if t[0] == job]
                gate = asyncio.Semaphore(WORKERS[job])

                async def one(task: Tuple[str, str, int, Any]) -> None:
                    _, item_id, rep, pair = task
                    async with gate:
                        if pair is None:
                            row = {"job": job, "id": item_id, "rep": rep, "ok": False, "tries": 0, "rejections": [], "calls": [],
                                   "error": "no full text"}
                        else:
                            row = await ask(client, job, item_id, rep, *pair)
                    rows.append(row)
                    handle.write(json.dumps(row, ensure_ascii=False) + "\n")
                    handle.flush()

                await asyncio.gather(*(asyncio.create_task(one(t)) for t in queue))
                print(f"{run} {job}: {sum(r['ok'] for r in rows if r['job'] == job)}/{len(queue)} ok, {client.spent:.2f} yuan so far", flush=True)
    return rows


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--run", required=True, choices=sorted(RUNS))
    parser.add_argument("--out", type=Path, default=Path("data/model-compare"))
    parser.add_argument("--text-dir", type=Path, default=Path("data/model-compare-text"))
    parser.add_argument("--jobs", default=",".join(JOBS))
    parser.add_argument("--pilot", action="store_true", help="two items per job")
    parser.add_argument("--budget", type=float, default=25.0, help="stop after this many yuan at list price")
    parser.add_argument("--study-ids", default="", help="only these papers of the study job, comma separated")
    parser.add_argument("--study-max-tokens", type=int, default=MAX_TOKENS["study"])
    args = parser.parse_args(argv)
    MAX_TOKENS["study"] = args.study_max_tokens
    key = os.getenv("ARK_API_KEY", "").strip()
    if not key:
        raise SystemExit("ARK_API_KEY is not set")
    jobs = [j for j in args.jobs.split(",") if j]
    if set(jobs) - set(JOBS):
        parser.error(f"--jobs takes {', '.join(JOBS)}")
    fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
    if args.study_ids:
        fixture["study"] = [p for p in fixture["study"] if p["id"] in args.study_ids.split(",")]
    tasks = tasks_of(fixture, jobs, args.pilot, args.text_dir)
    rows = asyncio.run(run_all(args.run, tasks, args.out, args.budget, key))
    summary = summarise(args.run, rows)
    text = json.dumps(summary, ensure_ascii=False, indent=1)
    (args.out / f"{args.run}-summary.json").write_text(text, encoding="utf-8")
    print(text)
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as handle:
            handle.write(f"```json\n{text}\n```\n")
    errors = sorted({r["error"] for r in rows if r.get("fatal")})
    for error in errors[:3]:
        print("refused:", error)
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
