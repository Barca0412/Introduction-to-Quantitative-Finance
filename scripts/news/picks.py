"""Let the LLM choose which candidates lead the issue (本周要闻, 本周必读): 1 to 5 of them.

The LLM only returns ids from the candidate list; the program writes every line from the
candidates' own checked text. Ids not in the list, or too many, are rejected and asked
again; if there is no LLM key or the answer stays unusable, a fixed rule is used.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any, Callable, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)
MAX_PICKS = 5

PROMPT = """你在为中文的金融从业者和学生编一份每周「全球 AI × 金融」周报，现在要选出{what}。

下面是本周的候选（JSON，每条有 id）。按{criteria}选，宁缺毋滥：真正重要的有几件就选几件，
最少 1 件，最多 {max} 件；同一件事只选一次。

只返回 JSON：{{"ids": ["...", "..."], "reason_zh": "一句话说明为什么选这几条"}}

候选：
{candidates}"""


def check_picks(raw: Any, valid: List[str], max_picks: int = MAX_PICKS) -> List[str]:
    if not isinstance(raw, dict) or not isinstance(raw.get("ids"), list):
        raise ValueError('answer must be {"ids": [...]}')
    ids = [str(i) for i in raw["ids"]]
    unknown = [i for i in ids if i not in valid]
    if unknown:
        raise ValueError(f"ids not in the candidates: {', '.join(unknown[:5])}")
    ids = list(dict.fromkeys(ids))
    if not 1 <= len(ids) <= max_picks:
        raise ValueError(f"choose 1 to {max_picks} ids, not {len(ids)}")
    return ids


async def _ask(candidates: List[Dict[str, Any]], what: str, criteria: str) -> Optional[Tuple[List[str], str]]:
    from scripts.arxiv_radar.config import LLM_API_KEY
    from scripts.arxiv_radar.llm_processor import LLMClient

    valid = [c["id"] for c in candidates]
    hint = ""
    async with LLMClient(LLM_API_KEY, 1) as client:
        for _ in range(3):
            content = PROMPT.format(what=what, criteria=criteria, max=MAX_PICKS,
                                    candidates=json.dumps(candidates, ensure_ascii=False, indent=1)) + hint
            reply = await client.call_llm([{"role": "user", "content": content}])
            try:
                raw = json.loads(re.search(r"\{.*\}", reply, re.S).group(0))
                return check_picks(raw, valid), str(raw.get("reason_zh") or "")
            except (AttributeError, ValueError) as exc:
                hint = f"\n\n上一次的回答不能用：{exc}。请改正。"
    return None


def choose(candidates: List[Dict[str, Any]], what: str, criteria: str, fallback: Callable[[], List[str]],
           use_llm: bool = True) -> Tuple[List[str], str]:
    """(ids, how they were chosen). `candidates` are dicts with an "id"."""
    if not candidates:
        return [], "没有候选"
    from scripts.arxiv_radar.config import LLM_API_KEY

    if use_llm and LLM_API_KEY:
        try:
            result = asyncio.run(_ask(candidates, what, criteria))
        except Exception as exc:  # network etc.
            logger.warning("LLM pick failed: %s", exc)
            result = None
        if result:
            ids, reason = result
            return ids, f"大模型选出 {len(ids)} 条" + (f"：{reason}" if reason else "")
    ids = fallback()[:MAX_PICKS]
    return ids, f"没有调用大模型，按固定规则选出 {len(ids)} 条"
