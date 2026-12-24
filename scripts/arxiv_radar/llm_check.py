"""Send one small request to each configured model upstream and say whether it works.

    python -m scripts.arxiv_radar.llm_check

Reads LLM_API_KEY / LLM_BASE_URL / LLM_MODEL (Alibaba Cloud Model Studio by default),
ARK_API_KEY / ARK_BASE_URL / ARK_MODEL (Volcengine Ark) and LLM_PROVIDER from the
environment or from .env in the repository root (see .env.example). Checks every
upstream that has a key, first the one LLM_PROVIDER picks. Prints the address, the model
and the reply, never the key. Exits with 1 when any check fails, so it can be used
before a long run.
"""

from __future__ import annotations

import asyncio
import json
import sys
import time
from urllib.parse import urlparse

from .config import LLM_UPSTREAMS, LLMUpstream
from .llm_processor import LLMClient

PROMPT = [
    {"role": "system", "content": "Reply with a JSON object only."},
    {"role": "user", "content": 'Return {"ok": true, "answer": <the sum of 17 and 25>} as JSON.'},
]


async def check_one(upstream: LLMUpstream) -> bool:
    host = urlparse(upstream.base_url).hostname or upstream.base_url
    print(f"[{upstream.name}] Address: {upstream.base_url}")
    print(f"[{upstream.name}] Model:   {upstream.model}")
    thinking = json.dumps(upstream.thinking_off) if upstream.thinking_off else "(nothing sent)"
    print(f"[{upstream.name}] Thinking switched off with: {thinking}")
    started = time.monotonic()
    try:
        async with LLMClient("", 1, upstreams=[upstream]) as client:
            # One try only: a wrong key or model should be reported at once, not retried.
            reply = await client.call_once(PROMPT)
    except Exception as exc:  # noqa: BLE001 - report whatever the API said
        print(f"[{upstream.name}] Failed after {time.monotonic() - started:.1f} s: {str(exc)[:400]}")
        if "401" in str(exc):
            print(f"[{upstream.name}] HTTP 401: the key is not accepted by {host}. Keys only work in "
                  "the region (and billing plan) they were created in.")
        return False
    print(f"[{upstream.name}] Reply in {time.monotonic() - started:.1f} s: {reply.strip()[:300]}")
    try:
        ok = json.loads(reply).get("answer") == 42
    except (ValueError, AttributeError):
        ok = False
    print(f"[{upstream.name}] " + ("OK: the model answers in JSON." if ok else
                                   "The model answered, but not with the expected JSON."))
    return ok


async def check() -> int:
    if not LLM_UPSTREAMS:
        print("No key: put LLM_API_KEY=... and/or ARK_API_KEY=... in .env in the repository root "
              "(see .env.example).")
        return 1
    print("Order: " + " -> ".join(u.name for u in LLM_UPSTREAMS))
    results = [await check_one(upstream) for upstream in LLM_UPSTREAMS]
    return 0 if all(results) else 1


def main() -> None:
    sys.exit(asyncio.run(check()))


if __name__ == "__main__":
    main()
