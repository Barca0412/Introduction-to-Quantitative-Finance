"""
LLM processing module for LLM-Finance-Radar.
Handles paper analysis via an OpenAI-compatible chat API: Alibaba Cloud Model Studio by default,
Volcengine Ark as the second upstream (see config.LLM_UPSTREAMS and LLMClient).
"""

import asyncio
import atexit
import functools
import logging
import os
import re
import socket
import sys
from pathlib import Path
from dataclasses import replace
from typing import Any, Awaitable, Callable, Dict, List, Optional, Sequence, Tuple

import aiohttp

from .config import (
    LLM_API_KEY,
    LLM_BASE_URL,
    LLM_UPSTREAMS,
    LLMUpstream,
    MODEL_NAME,
    MAX_CONCURRENT,
    MAX_RETRIES,
    REQUEST_TIMEOUT,
    CHECKPOINT_EVERY,
    PREDEFINED_TAGS,
)
from . import enrich
from .utils import Progress, has_any_term

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

FINANCE_TERMS = [
    "finance",
    "financial",
    "trading",
    "market microstructure",
    "market making",
    "stock",
    "portfolio",
    "asset pricing",
    "asset allocation",
    "credit",
    "risk management",
    "fraud detection",
    "quantitative finance",
    "option pricing",
    "derivative",
    "order book",
    "earnings call",
    "sec filing",
    "cryptocurrency",
    "defi",
    "banking",
    "loan default",
    "value-at-risk",
    "alpha",
]

NON_FINANCE_TERMS = [
    "advertising",
    "advertisement",
    "ad auction",
    "auto-bidding",
    "click-through",
    "conversion rate",
    "job advertisement",
    "labour market",
    "labor market",
    "student",
    "education",
    "renewable energy",
    "e-commerce",
    "recommendation feed",
]

TAG_SIGNALS = {
    "agent-planning": [
        "agent planning",
        "planning",
        "re-planning",
        "react",
        "reasoning and acting",
        "workflow",
        "autonomous agent",
        "task decomposition",
        "goal-oriented",
        "long-horizon",
    ],
    "deep-research": [
        "deep research",
        "research agent",
        "literature review",
        "survey generation",
        "evidence gathering",
        "fact-check",
        "multi-step search",
        "information synthesis",
        "report generation",
        "knowledge synthesis",
    ],
    "tool-use": [
        "tool use",
        "tool-use",
        "function calling",
        "api",
        "browser",
        "computer use",
        "external tool",
        "tool selection",
        "tool retrieval",
        "mcp",
    ],
    "multi-agent": [
        "multi-agent",
        "multiagent",
        "multiple agents",
        "agent collaboration",
        "agent debate",
        "agent communication",
        "agent team",
        "cooperative agents",
        "marl",
        "swarm",
    ],
    "memory": [
        "memory",
        "long-term memory",
        "episodic memory",
        "working memory",
        "context window",
        "kv cache",
        "persistent memory",
        "memory bank",
        "memory stream",
    ],
    "rag": [
        "retrieval-augmented",
        "rag",
        "retrieval augmented",
        "graph rag",
        "graphrag",
        "retriever",
        "vector search",
    ],
    "reasoning": [
        "reasoning",
        "chain-of-thought",
        "tree-of-thought",
        "cot",
        "logical reasoning",
        "mathematical reasoning",
        "reasoning trace",
        "inference-time compute",
    ],
    "time-series": [
        "time series",
        "time-series",
        "forecasting",
        "temporal",
        "sequential data",
        "multivariate time series",
        "anomaly detection",
    ],
}


def _paper_text(paper: Dict[str, Any]) -> str:
    return " ".join(
        [
            str(paper.get("title", "")),
            str(paper.get("abstract", "")),
            " ".join(str(keyword) for keyword in paper.get("keywords", [])),
        ]
    ).lower()


def _has_any(text: str, terms: List[str]) -> bool:
    return has_any_term(text, terms)


def validate_tags_for_paper(paper: Dict[str, Any], tags: List[str]) -> List[str]:
    """Prune obvious false-positive tags using deterministic rules."""
    text = _paper_text(paper)
    categories = [str(category) for category in paper.get("categories", [])]

    validated: List[str] = []
    for tag in tags:
        if tag in validated:
            continue

        if tag == "ai-finance":
            has_finance_signal = _has_any(text, FINANCE_TERMS) or any(
                category.startswith("q-fin.") for category in categories
            )
            has_non_finance_signal = _has_any(text, NON_FINANCE_TERMS)
            if not has_finance_signal or (has_non_finance_signal and not any(category.startswith("q-fin.") for category in categories)):
                continue

        elif tag in TAG_SIGNALS and not _has_any(text, TAG_SIGNALS[tag]):
            continue

        validated.append(tag)

    return validated[:3]


def fallback_tags_for_paper(paper: Dict[str, Any]) -> List[str]:
    """Produce conservative navigation tags when the LLM secret is unavailable."""
    text = _paper_text(paper)
    categories = [str(category) for category in paper.get("categories", [])]
    tags: List[str] = []

    if _has_any(text, FINANCE_TERMS) or any(category.startswith("q-fin.") for category in categories):
        tags.append("ai-finance")

    for tag, signals in TAG_SIGNALS.items():
        if _has_any(text, signals):
            tags.append(tag)

    return validate_tags_for_paper(paper, tags)


# The API refuses every request with these (no balance, bad or revoked key): retrying
# a paper, or moving on to the next one, cannot help. Switch upstream, or stop the batch.
FATAL_STATUSES = (401, 402, 403)
# Some providers answer an account problem with a 400/404 and an error code in the body.
FATAL_ERROR_CODES = (
    # Alibaba Cloud Model Studio: overdue account, or a model the region does not serve.
    "Arrearage", "model_not_found",
    # Volcengine Ark: overdue, account blocked, model or service not activated, plan expired.
    "AccountOverdueError", "ServiceOverdue", "InvalidAccountStatus", "ModelNotOpen",
    "ServiceNotOpen", "InvalidEndpointOrModel", "InvalidSubscription",
)
# 429s that mean a quota is used up, not "slow down": Ark's spending limit (安心体验模式),
# its free trial and daily token quota, and the OpenAI-style insufficient_quota.
QUOTA_ERROR_CODES = (
    "SetLimitExceeded", "AccountQuotaExceeded", "ModelAccountTpdRateLimitExceeded",
    "free trial quota", "insufficient_quota",
)
# Seconds before the second try of a request; doubled for each further try.
RETRY_BASE_DELAY = 2.0
# Move to the other upstream after this many 5xx answers or dropped connections in a row
# (any success resets the count). With a single upstream such errors are only retried.
FAILOVER_AFTER_SERVER_ERRORS = max(1, int(os.getenv("LLM_FAILOVER_AFTER_5XX", "6") or 6))


def is_fatal_response(status: int, body: str) -> bool:
    """True when the API will refuse every request, not just this one."""
    if status in FATAL_STATUSES:
        return True
    if status in (400, 404) and any(code in body for code in FATAL_ERROR_CODES):
        return True
    return status == 429 and any(code in body for code in QUOTA_ERROR_CODES)


def rejects_json_mode(status: int, body: str) -> bool:
    """A 400 that complains about response_format: the endpoint has no JSON mode."""
    lowered = body.lower()
    return status == 400 and ("response_format" in lowered or "json_object" in lowered)


# Names shown in job summaries.
UPSTREAM_LABELS = {"bailian": "阿里云百炼", "ark": "火山方舟"}


def upstream_label(name: str) -> str:
    return UPSTREAM_LABELS.get(name, name)


def refusal_reason(status: int, body: str) -> str:
    """A short plain-language reason for an account-level refusal, with the error code."""
    if any(code in body for code in ("Arrearage", "AccountOverdueError", "ServiceOverdue")):
        why = "账户欠费"
    elif status == 402:
        why = "余额不足"
    elif status == 429 or any(code in body for code in QUOTA_ERROR_CODES):
        why = "额度用完"
    elif status == 401 and "InvalidAccountStatus" in body:
        why = "账号状态异常"
    elif status == 401:
        why = "密钥无效"
    elif any(code in body for code in ("model_not_found", "ModelNotOpen", "ServiceNotOpen", "InvalidEndpointOrModel")):
        why = "模型没开通或不存在"
    elif "InvalidSubscription" in body:
        why = "套餐没订阅或已过期"
    elif status == 403:
        why = "没有权限"
    else:
        why = "拒绝请求"
    match = re.search(r'"code"\s*:\s*"([^"]+)"', body)
    detail = f"{match.group(1)}，HTTP {status}" if match else f"HTTP {status}"
    return f"{why}（{detail}）"


class FatalLLMError(Exception):
    """The LLM API refuses all requests (e.g. HTTP 402 Insufficient Balance).

    ``reason`` is the plain-language reason for summaries (refusal_reason)."""

    def __init__(self, message: str, reason: str = ""):
        super().__init__(message)
        self.reason = reason or message[:120]


class UpstreamServerError(Exception):
    """A 5xx answer, a timeout or a dropped connection: the upstream itself is failing."""


class _Switched(Exception):
    """Another request moved the client to the next upstream: send this one there too."""


class _UpstreamDown(Exception):
    """FAILOVER_AFTER_SERVER_ERRORS server errors in a row: time to move to the next upstream."""


class LLMBudgetExhausted(RuntimeError):
    """A batch stopped early on a FatalLLMError. ``papers`` holds the papers that were
    finished before the stop (enriched, or failed for their own reasons)."""

    def __init__(self, message: str, papers: List[Dict[str, Any]]):
        super().__init__(message)
        self.papers = papers


def async_retry(max_retries: int = 3, base_delay: float = 2.0):
    """
    Decorator for async function retry with exponential backoff.

    Args:
        max_retries: Maximum number of retry attempts
        base_delay: Base delay in seconds (doubled each retry)

    Returns:
        Decorated function
    """
    def decorator(func):
        @functools.wraps(func)
        async def wrapper(*args, **kwargs):
            last_exception = None
            for attempt in range(max_retries):
                try:
                    return await func(*args, **kwargs)
                except FatalLLMError:
                    raise
                except Exception as e:
                    last_exception = e
                    if attempt < max_retries - 1:
                        delay = base_delay * (2 ** attempt)
                        await asyncio.sleep(delay)
            exception = last_exception
            if exception is None:
                raise RuntimeError("async_retry failed without capturing an exception")
            raise exception
        return wrapper
    return decorator


def _client_upstreams(api_key: str, upstreams: Optional[Sequence[LLMUpstream]]) -> List[LLMUpstream]:
    """Upstreams for one client. Given ``upstreams`` win; otherwise the configured ones,
    starting from the one whose key was passed. A key that matches none of them is used
    alone, at the first upstream's address and model (no failover)."""
    if upstreams is not None:
        return [u for u in upstreams if u.api_key]
    if not api_key:
        return []
    configured = list(LLM_UPSTREAMS)
    for index, upstream in enumerate(configured):
        if upstream.api_key == api_key:
            return configured[index:] + configured[:index]
    template = configured[0] if configured else LLMUpstream("custom", LLM_BASE_URL, MODEL_NAME)
    return [replace(template, api_key=api_key)]


class RunReport:
    """What the model clients of this process did: which upstream answered how often,
    and every switch with its reason. Written as one line to the GitHub job summary when
    the process exits (write_run_summary), so nobody has to read the log."""

    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self.first: Optional[LLMUpstream] = None
        self.successes: Dict[str, int] = {}
        self.models: Dict[str, str] = {}
        self.switches: List[Tuple[str, str, str]] = []
        self.refused_all: Dict[str, str] = {}

    def started(self, upstream: LLMUpstream) -> None:
        if self.first is None:
            self.first = upstream
        self.models.setdefault(upstream.name, upstream.model)

    def success(self, upstream: LLMUpstream) -> None:
        self.started(upstream)
        self.successes[upstream.name] = self.successes.get(upstream.name, 0) + 1

    def switched(self, old: LLMUpstream, new: LLMUpstream, why: str) -> None:
        self.started(old)
        self.models.setdefault(new.name, new.model)
        if not any(s[0] == old.name and s[1] == new.name for s in self.switches):
            self.switches.append((old.name, new.name, why))

    def gave_up(self, reasons: Dict[str, str]) -> None:
        self.refused_all.update(reasons)

    def line(self, step: str = "") -> str:
        """One sentence in plain Chinese; empty when no model was asked."""
        if self.first is None:
            return ""
        head = f"**大模型**（`{step}`）：" if step else "**大模型**："
        if not self.switches:
            name = self.first.name
            text = (f"这一步用的是{upstream_label(name)}（`{self.models[name]}`），没有切换，"
                    f"成功 {self.successes.get(name, 0)} 次。")
        else:
            parts = []
            for number, (old, new, why) in enumerate(self.switches):
                start = f"先用{upstream_label(old)}，" if number == 0 else f"{upstream_label(old)}也"
                parts.append(f"{start}{why}，换到了{upstream_label(new)}（`{self.models[new]}`）")
            counts = "，".join(f"{upstream_label(n)} {self.successes.get(n, 0)} 次" for n in self.models)
            text = "；".join(parts) + f"。成功：{counts}。"
        if self.refused_all:
            refused = "、".join(f"{upstream_label(n)}{why}" for n, why in self.refused_all.items())
            text += f"最后{refused}，{'两家' if len(self.refused_all) > 1 else '唯一的上游'}都用不了，剩下的请求没有发出。"
        return head + text


RUN_REPORT = RunReport()
_SUMMARY_REGISTERED = False


def _step_name() -> str:
    """scripts/news/enrich.py -> news.enrich (the module the job step ran)."""
    path = Path(sys.argv[0]) if sys.argv and sys.argv[0] else None
    if path is None or path.suffix != ".py":
        return ""
    return f"{path.parent.name}.{path.stem}"


def write_run_summary(report: Optional[RunReport] = None, summary_path: Optional[str] = None) -> str:
    """Append the report's line to $GITHUB_STEP_SUMMARY (if set) and log it."""
    report = report or RUN_REPORT
    line = report.line(_step_name())
    if not line:
        return ""
    logger.info("%s", line.replace("**", ""))
    path = summary_path or os.getenv("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(line + "\n\n")
    return line


def _register_run_summary() -> None:
    global _SUMMARY_REGISTERED
    if not _SUMMARY_REGISTERED:
        _SUMMARY_REGISTERED = True
        atexit.register(write_run_summary)


def _announce(message: str) -> None:
    """Log it, and on GitHub Actions also show it as a warning on the run's page."""
    logger.warning(message)
    if os.getenv("GITHUB_ACTIONS") == "true":
        print(f"::warning title=LLM upstream switched::{message}", flush=True)


class LLMClient:
    """Async HTTP client for OpenAI-compatible chat completions, with failover.

    Requests go to the first upstream (config.LLM_UPSTREAMS: LLM_PROVIDER's first). When
    it refuses for account reasons, or answers ``FAILOVER_AFTER_SERVER_ERRORS`` 5xx in a
    row, the client moves to the next one and stays there for the rest of its life (one
    run). Only when the last upstream refuses too is FatalLLMError raised, so a batch
    stops as before.
    """

    def __init__(
        self,
        api_key: str,
        max_concurrent: int = MAX_CONCURRENT,
        upstreams: Optional[Sequence[LLMUpstream]] = None,
    ):
        self.upstreams = _client_upstreams(api_key, upstreams)
        if not self.upstreams:
            raise ValueError("LLM_API_KEY (or ARK_API_KEY) is required for LLM processing")
        self.active = 0
        self.switches: List[str] = []
        self.max_concurrent = max_concurrent
        self.semaphore = asyncio.Semaphore(max_concurrent)
        self.session: Optional[aiohttp.ClientSession] = None
        self._server_errors = 0
        self._refusals: Dict[str, str] = {}
        self._reasons: Dict[str, str] = {}
        self._no_json_mode: set = set()
        _register_run_summary()

    @property
    def upstream(self) -> LLMUpstream:
        """The upstream new requests go to."""
        return self.upstreams[self.active]

    async def __aenter__(self):
        connector = aiohttp.TCPConnector(
            limit=self.max_concurrent,
            limit_per_host=max(1, self.max_concurrent),
            ttl_dns_cache=600,
            use_dns_cache=True,
            family=socket.AF_INET,
            enable_cleanup_closed=True,
        )
        self.session = aiohttp.ClientSession(connector=connector)
        return self

    async def __aexit__(self, exc_type, exc_val, exc_tb):
        if self.session:
            await self.session.close()

    def _fail_over(self, index: int, reason: str, why: str) -> bool:
        """Move past upstream ``index``. False when there is nothing left to move to."""
        if self.active != index:
            return True  # another request has already moved on
        if index + 1 >= len(self.upstreams):
            return False
        old, new = self.upstreams[index], self.upstreams[index + 1]
        self.active = index + 1
        self._server_errors = 0
        message = (
            f"LLM upstream {old.name} ({old.model}) {reason}; switching to {new.name} "
            f"({new.base_url}, model {new.model}) for the rest of this run"
        )
        self.switches.append(message)
        RUN_REPORT.switched(old, new, why)
        _announce(message)
        return True

    async def call_llm(self, messages: List[Dict[str, str]]) -> str:
        """Ask the active upstream, retrying ordinary errors (MAX_RETRIES tries in all)
        and moving to the next upstream on account-level refusals or repeated 5xx.

        Raises FatalLLMError when every upstream refuses, or the last error otherwise.
        """
        while True:
            index = self.active
            try:
                return await self._call_with_retries(index, messages)
            except _Switched:
                continue
            except FatalLLMError as exc:
                name = self.upstreams[index].name
                self._refusals[name] = str(exc)
                self._reasons[name] = exc.reason
                if not self._fail_over(index, f"refused the request ({str(exc)[:200]})", exc.reason):
                    RUN_REPORT.gave_up(dict(self._reasons))
                    if len(self._refusals) > 1:
                        raise FatalLLMError(
                            "every LLM upstream refused: "
                            + "; ".join(f"{name}: {err}" for name, err in self._refusals.items()),
                            "、".join(f"{upstream_label(n)}{why}" for n, why in self._reasons.items()),
                        ) from exc
                    raise
            except _UpstreamDown as exc:
                cause = exc.__cause__
                why = f"连续 {self._server_errors} 次服务端出错或连不上"
                if not self._fail_over(index, f"kept failing ({exc}, last: {str(cause)[:200]})", why):
                    raise cause if cause is not None else exc

    async def call_once(self, messages: List[Dict[str, str]]) -> str:
        """One request to the active upstream: no retry, no failover (for llm_check)."""
        return await self._post(self.upstream, messages)

    async def _call_with_retries(self, index: int, messages: List[Dict[str, str]]) -> str:
        upstream = self.upstreams[index]
        last: Optional[Exception] = None
        for attempt in range(MAX_RETRIES):
            if self.active != index:
                raise _Switched()
            try:
                reply = await self._post(upstream, messages)
            except FatalLLMError:
                raise
            except UpstreamServerError as exc:
                last = exc
                self._server_errors += 1
                if self._server_errors >= FAILOVER_AFTER_SERVER_ERRORS and index + 1 < len(self.upstreams):
                    raise _UpstreamDown(f"{self._server_errors} server errors in a row") from exc
            except Exception as exc:  # other HTTP errors, bad JSON: retried as before
                last = exc
            else:
                self._server_errors = 0
                RUN_REPORT.success(upstream)
                return reply
            if attempt < MAX_RETRIES - 1:
                await asyncio.sleep(RETRY_BASE_DELAY * (2 ** attempt))
        if last is None:
            raise RuntimeError("call_llm failed without capturing an exception")
        raise last

    async def _post(self, upstream: LLMUpstream, messages: List[Dict[str, str]]) -> str:
        if self.session is None:
            raise RuntimeError("LLMClient session has not been initialized")
        headers = {
            "Authorization": f"Bearer {upstream.api_key}",
            "Content-Type": "application/json",
        }
        payload: Dict[str, Any] = {
            "model": upstream.model,
            "messages": messages,
            "temperature": 0.1,  # Low temperature for consistent output
        }
        if upstream.name not in self._no_json_mode:
            payload["response_format"] = {"type": "json_object"}
        payload.update(upstream.thinking_off)

        async with self.semaphore:
            try:
                async with self.session.post(
                    upstream.api_url,
                    headers=headers,
                    json=payload,
                    timeout=aiohttp.ClientTimeout(total=REQUEST_TIMEOUT),
                ) as response:
                    if response.status == 200:
                        data = await response.json()
                        return data["choices"][0]["message"]["content"]
                    error_text = await response.text()
            except (aiohttp.ClientConnectionError, asyncio.TimeoutError) as exc:
                raise UpstreamServerError(f"{upstream.name}: {type(exc).__name__}: {exc}") from exc

        status = response.status
        if is_fatal_response(status, error_text):
            raise FatalLLMError(f"API error {status}: {error_text[:300]}", refusal_reason(status, error_text))
        if "response_format" in payload and rejects_json_mode(status, error_text):
            # Every prompt asks for JSON in words too, and answers are parsed leniently.
            self._no_json_mode.add(upstream.name)
            logger.warning("LLM upstream %s has no JSON mode; asking without response_format", upstream.name)
            return await self._post(upstream, messages)
        if status >= 500:
            raise UpstreamServerError(f"API error {status}: {error_text[:300]}")
        raise Exception(f"API error {status}: {error_text}")


# How many times one paper is re-asked when its answer fails validation (S3, 4.3.7).
VALIDATION_RETRIES = 2


async def process_paper(
    paper: Dict[str, Any],
    client: LLMClient
) -> Dict[str, Any]:
    """Enrich one paper with the v2 format (enrich.py): relevance, classification,
    Chinese TL;DR and points, keywords and more.

    An answer that fails validation is re-asked up to VALIDATION_RETRIES times with the
    reason attached. If it still fails, the paper keeps what it already had (an older
    enrichment, or rule tags), and the failure is counted so it is retried later.
    """
    if not paper.get("title") or not paper.get("abstract"):
        return paper

    error_hint: Optional[str] = None
    for _ in range(VALIDATION_RETRIES + 1):
        try:
            response_text = await client.call_llm(enrich.build_messages(paper, error_hint))
            result, warnings = enrich.validate(enrich.extract_json(response_text), paper)
        except enrich.EnrichError as exc:
            error_hint = str(exc)
            continue
        except FatalLLMError:
            raise  # not this paper's fault: the batch stops, nothing is counted
        except Exception as exc:  # HTTP errors after call_llm's own retries
            logger.error("LLM call failed for %s: %s: %r", paper.get("id", "unknown"), type(exc).__name__, exc)
            error_hint = f"{type(exc).__name__}: {exc}"
            break
        result["tags"] = validate_tags_for_paper(paper, result["tags"])
        if result["relevance"] >= 2 and "ai-finance" not in result["tags"]:
            result["tags"] = ["ai-finance"] + result["tags"][:2]
        enrich.apply_result(paper, result, warnings)
        logger.info("Processed paper %s: relevance %s", paper["id"], result["relevance"])
        return paper

    logger.error("Enrichment failed for %s: %s", paper.get("id", "unknown"), error_hint)
    enrich.record_failure(paper, error_hint or "unknown error")
    if not paper.get("tags"):
        paper["tags"] = fallback_tags_for_paper(paper)
    return paper


async def process_papers_batch(
    papers: List[Dict[str, Any]],
    concurrency: int = MAX_CONCURRENT,
    checkpoint: Optional[Callable[[List[Dict[str, Any]]], Awaitable[None]]] = None,
    checkpoint_every: Optional[int] = None,
) -> List[Dict[str, Any]]:
    """Process a batch of papers concurrently; returns them in input order.

    ``checkpoint`` is awaited with all papers finished so far after every
    ``checkpoint_every`` of them, so a crash or a stop loses at most that many.

    On a FatalLLMError (e.g. HTTP 402, no balance) no further calls are started and
    LLMBudgetExhausted is raised with the papers finished before the stop. Papers that
    were not reached are left untouched and get no failure count.
    """
    if not LLM_API_KEY:
        logger.warning(
            "LLM_API_KEY is not configured; using deterministic fallback tags"
        )
        return [
            {
                **paper,
                "tags": fallback_tags_for_paper(paper),
                "keywords": list(paper.get("keywords", [])),
                "summary_zh": str(paper.get("summary_zh", "")),
            }
            for paper in papers
        ]

    every = checkpoint_every or CHECKPOINT_EVERY
    fatal: List[str] = []
    finished: List[Dict[str, Any]] = []
    results: List[Optional[Dict[str, Any]]] = [None] * len(papers)
    queue: "asyncio.Queue[int]" = asyncio.Queue()
    for index in range(len(papers)):
        queue.put_nowait(index)

    progress = Progress("LLM enrichment", len(papers), logger)

    async with LLMClient(LLM_API_KEY, concurrency) as client:

        async def worker() -> None:
            # A fixed pool of workers, each taking the next paper only while no fatal
            # error has been seen: after a 402 nothing new is sent.
            while not fatal and not queue.empty():
                index = queue.get_nowait()
                try:
                    result = await process_paper(papers[index].copy(), client)
                except FatalLLMError as exc:
                    if not fatal:
                        fatal.append(str(exc))
                        logger.error("Stopping the LLM batch: %s", exc)
                    return
                results[index] = result
                finished.append(result)
                progress.update(ok=not result.get("last_error"))
                if checkpoint and len(finished) % every == 0:
                    await checkpoint(list(finished))

        await asyncio.gather(*(worker() for _ in range(max(1, concurrency))))

    if fatal:
        raise LLMBudgetExhausted(fatal[0], finished)
    return [result for result in results if result is not None]


def process_papers_sync(papers: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Synchronous wrapper for processing papers.

    Args:
        papers: List of papers to process

    Returns:
        List of processed papers
    """
    return asyncio.run(process_papers_batch(papers))
