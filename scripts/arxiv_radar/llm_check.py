"""Send one small request to the configured model and say whether it works.

    python -m scripts.arxiv_radar.llm_check

Reads LLM_API_KEY, LLM_BASE_URL and LLM_MODEL from the environment or from .env in the
repository root (see .env.example). Prints the address, the model and the reply, never
the key. Exits with 1 when the call fails, so it can be used before a long run.
"""

from __future__ import annotations

import asyncio
import json
import sys
import time
from urllib.parse import urlparse

from .config import LLM_API_KEY, LLM_BASE_URL, MODEL_NAME, THINKING_OFF_FIELDS
from .llm_processor import LLMClient

PROMPT = [
    {"role": "system", "content": "Reply with a JSON object only."},
    {"role": "user", "content": 'Return {"ok": true, "answer": <the sum of 17 and 25>} as JSON.'},
]


async def check() -> int:
    host = urlparse(LLM_BASE_URL).hostname or LLM_BASE_URL
    print(f"Address: {LLM_BASE_URL}")
    print(f"Model:   {MODEL_NAME}")
    print(f"Thinking switched off with: {json.dumps(THINKING_OFF_FIELDS) if THINKING_OFF_FIELDS else '(nothing sent)'}")
    if not LLM_API_KEY:
        print("No key: put LLM_API_KEY=... in .env in the repository root (see .env.example).")
        return 1
    started = time.monotonic()
    try:
        async with LLMClient(LLM_API_KEY, 1) as client:
            # One try only: a wrong key or model should be reported at once, not retried.
            reply = await client.call_llm.__wrapped__(client, PROMPT)
    except Exception as exc:  # noqa: BLE001 - report whatever the API said
        print(f"Failed after {time.monotonic() - started:.1f} s: {str(exc)[:400]}")
        if "401" in str(exc):
            print(f"HTTP 401: the key is not accepted by {host}. Keys only work in the region "
                  "(and billing plan) they were created in.")
        return 1
    print(f"Reply in {time.monotonic() - started:.1f} s: {reply.strip()[:300]}")
    try:
        ok = json.loads(reply).get("answer") == 42
    except (ValueError, AttributeError):
        ok = False
    print("OK: the model answers in JSON." if ok else "The model answered, but not with the expected JSON.")
    return 0 if ok else 1


def main() -> None:
    sys.exit(asyncio.run(check()))


if __name__ == "__main__":
    main()
