"""The English of a Chinese journal's author line: names in pinyin, institutions from orgs_en.yaml.

The Chinese journals give authors and institutions in Chinese; the English pages show the names in
pinyin, given name first ("Aimin Zeng"), as the pages of the authors do, and the institutions under
their own English names ("School of Accounting, Zhejiang Gongshang University"). site_data.py writes
both beside the Chinese ones on every run, so a new paper has them without a step by hand. A school
that is not in orgs_en.yaml leaves the university alone, an unknown institution leaves the line
empty, a name with a character neither pinyin.txt nor names_en.yaml (chars) has stays in Chinese; missing() says what to add.
"""

from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Iterable, List, Tuple

import yaml

from . import authors

ORGS_FILE = Path(__file__).with_name("orgs_en.yaml")
NAMES_FILE = Path(__file__).with_name("names_en.yaml")
_HAN = re.compile(r"[㐀-鿿]")
_COUNTRY = re.compile(r"^(?:英国|美国|澳大利亚|加拿大|新加坡(?!管理大学|国立大学)|日本|德国|法国(?!开发署)|荷兰|瑞士|韩国)")
_SPLIT = re.compile(r"[、/／,，;；↑]")


def is_chinese(text: str) -> bool:
    return bool(_HAN.search(text or ""))


def _brackets(text: str) -> str:
    return text.replace("(", "（").replace(")", "）")


@lru_cache(maxsize=1)
def _tables() -> Dict[str, Dict[str, str]]:
    raw = yaml.safe_load(ORGS_FILE.read_text(encoding="utf-8"))
    out = {key: {_brackets(re.sub(r"\s+", "", str(zh))): str(en) for zh, en in (raw.get(key) or {}).items()} for key in ("institutions", "units", "units_at", "whole")}
    known = {_brackets(zh): en[0] for zh, en in authors.load_institutions().items() if en}
    out["institutions"] = {**known, **out["institutions"]}
    own = yaml.safe_load(NAMES_FILE.read_text(encoding="utf-8")) or {}
    for key in ("names", "chars"):
        out[key] = {str(zh): str(en) for zh, en in (own.get(key) or {}).items()}
    return out


# ---------- names ----------

def name_en(name: str) -> str:
    """曾爱民 -> "Aimin Zeng"; names_en.yaml first (a name the characters do not give: 马·阿伊莎).
    A name already in Latin letters is kept; '' for one that cannot be spelled."""
    clean = re.sub(r"\s+", "", name) if is_chinese(name) else name.strip()
    known = _tables()["names"].get(clean)
    if known or not is_chinese(clean):
        return known or clean
    family, given = authors.pinyin_name(clean)
    if not family and any(c in _tables()["chars"] for c in clean):   # 刘玚: a character pinyin.txt lacks
        table = {**authors.pinyin_table(), **_tables()["chars"]}
        parts = authors.split_name(clean)
        if all(parts) and all(c in table for p in parts for c in p):
            family = (authors.pinyin_name(parts[0] + "一")[0] or table[parts[0]]) if len(parts[0]) == 1 else "".join(table[c] for c in parts[0])
            given = "".join(table[c] for c in parts[1])
    if family:
        return f"{given.capitalize()} {family.capitalize()}"
    # 简苏尔·居来提, 哈斯木其尔: not a family name and a given name; each part in the order printed.
    table = authors.pinyin_table()
    parts = [p for p in re.split(r"[·•・.]", clean) if p]
    if (len(parts) > 1 or len(clean) > 4) and all(c in table for p in parts for c in p):
        return " ".join("".join(table[c] for c in p).capitalize() for p in parts)
    return ""


# ---------- institutions ----------

def _clean(line: str) -> str:
    line = re.sub(r"[\w.]+@[\w.]+(?:（[^）]*）)?", "", _brackets(re.sub(r"\s+", "", line)))
    return line.strip("。.;；,，、")


def _head(part: str) -> Tuple[str, str]:
    """(institution, the rest) of one part; ("", part) when it starts with no institution in the table."""
    part = _COUNTRY.sub("", part) or part
    table = _tables()["institutions"]
    for end in range(len(part), 1, -1):
        if part[:end] in table:
            return part[:end], part[end:]
    return "", part


def _unit(inst: str, unit: str) -> str:
    """The English of a school inside an institution: its own name first, then the usual one. Two in
    one string ("经济学院金融系", "金融学院和ESG研究所") are put together from their parts; '' when unknown."""
    tables = _tables()
    get = lambda u: tables["units_at"].get(f"{inst}/{u}") or tables["units"].get(u, "")
    if get(unit):
        return get(unit)
    for i in range(2, len(unit) - 2):   # "经济学院金融系与王亚南经济研究院": two side by side
        if unit[i] in "和与":
            first, second = _unit(inst, unit[:i]), _unit(inst, unit[i + 1:])
            if first and second:
                return f"{first} / {second}"
    for i in range(len(unit) - 1, 1, -1):   # "经济学院金融系": one inside the other
        outer, inner = get(unit[:i]), _unit(inst, unit[i:]) if get(unit[:i]) else ""
        if outer and inner:
            return f"{inner}, {outer}"
    return ""


def _parse(line: str) -> Tuple[str, List[str]]:
    """(the English of an institution line, the parts the tables do not know)."""
    tables, unknown = _tables(), []
    line = _clean(line)
    if not is_chinese(line):
        return line, []
    if line in tables["whole"]:
        return tables["whole"][line], []
    groups: List[Tuple[str, List[str]]] = []   # (institution, its schools), in the order printed
    lines: List[str] = []

    def close() -> None:
        for inst, units in groups:
            listed = " / ".join(units)   # as 金融研究 prints them: "School of Finance / School of Economics, …"
            lines.append(f"{listed}, {inst}" if listed else inst)
        groups.clear()

    head = ""
    for part in filter(None, _SPLIT.split(line)):
        if part in tables["whole"] and not (head and _unit(head, part)):
            close()
            head = ""
            lines.append(tables["whole"][part])
            continue
        inst, rest = _head(part)
        if not inst and not head:
            unknown.append(part)
            continue
        if inst:
            head = inst
        elif part in ("讲师", "教授", "副教授"):
            continue
        name = tables["institutions"][head]
        unit = _unit(head, rest) if rest else ""
        if rest and not unit:
            unknown.append(f"{head}/{rest}")
        if not groups or groups[-1][0] != name:
            groups.append((name, []))
        if unit and unit not in groups[-1][1]:
            groups[-1][1].append(unit)
    close()
    return "; ".join(dict.fromkeys(lines)), unknown


def org_en(line: str) -> str:
    """上海财经大学会计学院 -> "School of Accounting, Shanghai University of Finance and Economics"; '' when unknown."""
    return _parse(line or "")[0]


def paper_en(paper: Dict[str, Any], own: Dict[int, str]) -> List[str]:
    """The names of a paper's authors as the English pages show them, in the authors' order; [] when no
    name is Chinese. `own` has the English names of the authors who have a page, by place, so that the
    paper and the page write a person the same way. '' for a name that cannot be spelled (missing())."""
    names = paper.get("authors") or []
    if not any(is_chinese(n) for n in names):
        return []
    return [own.get(i) or name_en(n) for i, n in enumerate(names)]


def missing(papers: Iterable[Dict[str, Any]]) -> Dict[str, List[str]]:
    """What the tables lack for these papers: {names, orgs}, to be added to names_en.yaml and orgs_en.yaml."""
    names, orgs = {}, {}
    for paper in papers:
        names.update({n: 1 for n in paper.get("authors") or [] if is_chinese(n) and not name_en(n)})
        for line in paper.get("orgs") or []:
            orgs.update({part: 1 for part in _parse(line or "")[1]})
    return {"names": list(names), "orgs": list(orgs)}
