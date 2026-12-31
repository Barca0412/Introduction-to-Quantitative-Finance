"""The people of the conference programs: names the programs misprint, and everyone in English.

Programs held in China print names and institutions in Chinese. The English pages show them the way
the pages of the Chinese journals do (scripts/journals/names_en.py): pinyin, given name first, and
the institutions' own English names. people.yaml says which printed names are two people run
together, carry their institution or have the family name last, and how a scholar with an English
name of their own writes it. items.json keeps what the program prints; site_data.py applies this
to a copy on every run.
"""

from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Iterable, List

import yaml

from ..journals import names_en

FILE = Path(__file__).with_name("people.yaml")
is_chinese = names_en.is_chinese
# The foot of an EditorialExpress program, read as the last session's second discussant.
_FOOTER = re.compile(r"This program was last updated")
# "HouKewei", "CONGLin William": a Latin name whose parts the program ran together.
_GLUED = re.compile(r"[^\s]*[a-z][A-Z][^\s]*|[A-Z]{3,}[a-z].*")
_ORG_WORD = re.compile(r"大学|学院|研究院|研究所|银行|公司")


@lru_cache(maxsize=1)
def _tables() -> Dict[str, Dict[str, Any]]:
    raw = yaml.safe_load(FILE.read_text(encoding="utf-8")) or {}
    return {key: raw.get(key) or {} for key in ("printed", "orgs", "names")}


def _person(row: Dict[str, Any]) -> List[Dict[str, Any]]:
    """One printed entry -> the people in it."""
    tables = _tables()
    org = tables["orgs"].get(row.get("org") or "", row.get("org") or "")
    out = []
    for entry in tables["printed"].get(row.get("name") or "", []):
        name, _, own = (part.strip() for part in entry.partition("|"))
        out.append({**row, "name": name, "org": org or own})
    return out or [{**row, "org": org}]


def _people(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for row in rows:
        name = row.get("name") or ""
        if _FOOTER.match(name):
            continue
        # "刘", "力": one name of two characters the program set with a space between them.
        if out and len(name) == 1 and is_chinese(name) and len(out[-1]["name"]) == 1 and is_chinese(out[-1]["name"]):
            out[-1] = {**out[-1], "name": out[-1]["name"] + name, "org": out[-1].get("org") or row.get("org") or ""}
            continue
        out += _person(row)
    return out


def tidy(item: Dict[str, Any]) -> Dict[str, Any]:
    """A paper with its people as they should read; the item itself is not changed."""
    out = dict(item)
    for key in ("authors", "discussants", "chair"):
        if item.get(key):
            out[key] = _people(item[key])
    if (item.get("presenter") or {}).get("name"):
        two = _person(item["presenter"])
        out["presenter"] = {**two[0], "name": "、".join(p["name"] for p in two)}
    return out


def name_en(name: str) -> str:
    """The name on an English page; '' when it cannot be spelled."""
    if not is_chinese(name):
        return name
    if "、" in name:   # two presenters
        parts = [name_en(part) for part in name.split("、")]
        return ", ".join(parts) if all(parts) else ""
    latin = re.fullmatch(r"([^（(]*[A-Za-z][^（(]*)[（(][^）)]*[）)]", name)   # Yang Song（宋阳）
    if latin and not is_chinese(latin.group(1)):
        return latin.group(1).strip()
    return _tables()["names"].get(name) or names_en.name_en(name)


def authors_en(names: List[str]) -> List[str]:
    """The authors as the English pages list them, in their order; [] when no name is Chinese."""
    return [name_en(n) for n in names] if any(is_chinese(n) for n in names) else []


def english(names: Iterable[str], orgs: Iterable[str]) -> Dict[str, str]:
    """{Chinese name or institution: its English}, for those that have one."""
    out = {n: name_en(n) for n in names if is_chinese(n)}
    out.update({o: names_en.org_en(o) for o in orgs if is_chinese(o)})
    return {zh: en for zh, en in sorted(out.items()) if en}


def missing(items: Iterable[Dict[str, Any]]) -> Dict[str, List[str]]:
    """What a new program brings that the tables cannot write: {names, orgs}; names that look like more
    than one name, or like a name whose parts are run together, are listed too."""
    names, orgs = {}, {}
    for it in items:
        for p in [*(it.get("authors") or []), *(it.get("discussants") or []), *(it.get("chair") or []), it.get("presenter") or {}]:
            for name in filter(is_chinese, (p.get("name") or "").split("、")):
                glued = len(re.sub(r"[A-Za-z.\s（）()-]", "", name)) > 4 and "·" not in name and name not in _tables()["names"]
                if glued or _ORG_WORD.search(name) or not name_en(name):
                    names[name] = 1
            if _GLUED.fullmatch(p.get("name") or ""):
                names[p["name"]] = 1
            if is_chinese(p.get("org") or ""):
                orgs.update({part: 1 for part in names_en._parse(p["org"])[1]})
    return {"names": list(names), "orgs": list(orgs)}
