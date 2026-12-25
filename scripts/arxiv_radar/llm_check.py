"""Send one small request to each model upstream and say whether it works.

    python -m scripts.arxiv_radar.llm_check

Checks both upstreams, in the order the daily jobs use them (LLM_PROVIDER's first):
Alibaba Cloud Model Studio (LLM_API_KEY, LLM_BASE_URL, LLM_MODEL) and Volcengine Ark
(ARK_API_KEY, ARK_BASE_URL, ARK_MODEL), from the environment or from .env in the
repository root. On GitHub this is the "LLM upstream check" workflow, which uses the
repository secrets; the result table goes to the job summary. Prints the address, the
model and the reply, never the key.

Exits with 1 only when no upstream works (the daily jobs could not run); a single
failing upstream is reported in the table but the check still passes, because the jobs
switch to the other one by themselves.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import time
from dataclasses import dataclass
from typing import List, Optional

from .config import LLM_FAILOVER_OFF, LLMUpstream, build_llm_upstreams
from .llm_processor import FatalLLMError, LLMClient, upstream_label

PROMPT = [
    {"role": "system", "content": "Reply with a JSON object only."},
    {"role": "user", "content": 'Return {"ok": true, "answer": <the sum of 17 and 25>} as JSON.'},
]


@dataclass
class Result:
    upstream: LLMUpstream
    ok: bool
    note: str
    seconds: Optional[float] = None


def _redact(text: str, upstream: LLMUpstream) -> str:
    text = " ".join(str(text).split())
    return text.replace(upstream.api_key, "***") if upstream.api_key else text


async def check_one(upstream: LLMUpstream) -> Result:
    if not upstream.api_key:
        secret = "ARK_API_KEY" if upstream.name == "ark" else "LLM_API_KEY"
        return Result(upstream, False, f"没有密钥（secret {secret} 没建或是空的）")
    started = time.monotonic()
    try:
        async with LLMClient("", 1, upstreams=[upstream]) as client:
            # One try only: a wrong key or model should be reported at once, not retried.
            reply = await client.call_once(PROMPT)
    except FatalLLMError as exc:
        return Result(upstream, False, f"{exc.reason}：{_redact(exc, upstream)[:300]}",
                      time.monotonic() - started)
    except Exception as exc:  # noqa: BLE001 - report whatever the API said
        return Result(upstream, False, f"请求失败：{_redact(exc, upstream)[:300]}", time.monotonic() - started)
    seconds = time.monotonic() - started
    try:
        ok = json.loads(reply).get("answer") == 42
    except (ValueError, AttributeError):
        ok = False
    shown = _redact(reply, upstream)[:120]
    return Result(upstream, ok, "能用，按 JSON 回答" if ok else f"有回答，但不是要的 JSON：{shown}", seconds)


def report(results: List[Result]) -> str:
    """The Markdown for the job summary."""
    order = " → ".join(upstream_label(r.upstream.name) for r in results)
    working = [r for r in results if r.ok]
    if len(working) == len(results):
        verdict = "两家都能用：主用的那家出问题时会自动换到另一家。"
    elif working:
        verdict = (f"只有{upstream_label(working[0].upstream.name)}能用：每天的任务会自动用它，"
                   "另一家要等修好才能当备用。")
    else:
        verdict = "两家都用不了：每天的任务调不了大模型，需要先处理下表里的问题。"
    lines = [
        "## 大模型上游检查",
        "",
        verdict,
        "",
        f"每天的任务按这个顺序用：{order}" + ("（LLM_FAILOVER=false：出错时不切换）" if LLM_FAILOVER_OFF else ""),
        "",
        "| 上游 | 模型 | 结果 | 用时 | 说明 |",
        "| --- | --- | --- | --- | --- |",
    ]
    for r in results:
        seconds = f"{r.seconds:.1f} 秒" if r.seconds is not None else "—"
        note = r.note.replace("|", "\\|")
        lines.append(f"| {upstream_label(r.upstream.name)} | `{r.upstream.model}` | "
                     f"{'✅ 通' if r.ok else '❌ 不通'} | {seconds} | {note} |")
    return "\n".join(lines) + "\n"


async def check() -> int:
    results = [await check_one(upstream) for upstream in build_llm_upstreams(include_missing=True)]
    text = report(results)
    print(text)
    path = os.getenv("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(text + "\n")
    return 0 if any(r.ok for r in results) else 1


def main() -> None:
    sys.exit(asyncio.run(check()))


if __name__ == "__main__":
    main()
