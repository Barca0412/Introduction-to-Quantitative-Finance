"""Chinese paper titles and session names in English, for the English pages.

titles_en.json has them by the Chinese the program prints: `titles` (a paper a journal published
with an English title of its own takes that one) and `sessions` (without the number: 公司金融14组 is
公司金融 + 14). A paper of a later program gets its English title from the model that describes it
(describe.py: title_en, session_en on the paper); the table comes first, so a line there also
corrects the model. A title with neither stays in Chinese and site_data.py says so.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Iterable, List, Tuple

from ..journals.names_en import is_chinese

FILE = Path(__file__).with_name("titles_en.json")
_ROOM = re.compile(r"^分会场\s*\d+\s*")
_NUMBER = re.compile(r"^(.*?\S)\s*(\d+)\s*组?$")
_SAME_NAME = re.compile(r"^(.*)（分会场 (\d+)）$")   # site_data.py _session_names


def _key(text: str) -> str:
    """Programs set the same title with other spaces and dashes in the next version."""
    return re.sub(r"[\W_]+", "", text or "").lower()


@lru_cache(maxsize=1)
def _tables() -> Dict[str, Dict[str, str]]:
    raw = json.loads(FILE.read_text(encoding="utf-8"))
    return {part: {_key(zh): en for zh, en in raw[part].items()} for part in ("titles", "sessions")}


def title_en(item: Dict[str, Any]) -> str:
    """A paper's title in English; '' when the title is not Chinese or has no English yet."""
    title = item.get("title") or ""
    return (_tables()["titles"].get(_key(title)) or item.get("title_en") or "") if is_chinese(title) else ""


def split_session(name: str) -> Tuple[str, str]:
    """'公司金融14组' -> ('公司金融', '14'); the room number in front (分会场 46) is dropped."""
    name = _ROOM.sub("", name or "").strip()
    m = _NUMBER.match(name)
    return (m.group(1), m.group(2)) if m else (name, "")


def session_en(name: str, item: Dict[str, Any] | None = None) -> str:
    """A session's name in English; '' when it is not Chinese or has no English yet."""
    if not is_chinese(name or ""):
        return ""
    shared = _SAME_NAME.match(name)
    if shared:
        en = session_en(shared.group(1), item) or ("" if is_chinese(shared.group(1)) else shared.group(1))
        return f"{en} (Session {shared.group(2)})" if en else ""
    base, number = split_session(name)
    en = _tables()["sessions"].get(_key(base))
    return f"{en} {number}".strip() if en else (item or {}).get("session_en") or ""


def missing(items: Iterable[Dict[str, Any]]) -> Dict[str, List[str]]:
    """The Chinese titles and session names that have no English."""
    titles, sessions = {}, {}
    for it in items:
        if is_chinese(it.get("title") or "") and not title_en(it):
            titles[it["title"]] = 1
        if is_chinese(it.get("session") or "") and not session_en(it["session"], it):
            sessions[it["session"]] = 1
    return {"titles": list(titles), "sessions": list(sessions)}
