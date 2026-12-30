"""The authors of the Chinese journals' papers who get a page of their own: data/journals/authors.json.

    python -m scripts.journals.authors            # from items.json, as site_data.py does on every run

A page (/library/author/<id>/) is built for a person with at least MIN_PAPERS papers on the site in
the Chinese journals (sources.yaml, group: domestic). Everything here is computed from the papers on
every run: a new paper by a person who has a page is on that page after the next run, and a person
who reaches MIN_PAPERS gets a page, with no step by hand.

Who is one person. Two papers under the same name are by the same person only when
  - the institutions name the same university or organisation (institutions(): "西南财经大学金融学院"
    and "西南财经大学中国金融研究院" are both 西南财经大学), or
  - the two papers share a co-author's name.
A paper that gives the author no institution joins a person only through a shared co-author. The
same name at two universities with no shared co-author stays two people: several pairs of scholars
do share a name (何青 at 中国人民大学 and at 南开大学), and one of them moving is not told apart from
that by dates. What was found by looking such a case up is kept in authors.yaml, which this program
follows before its own rules: an institution for a paper that gives none, institutions that are the
same person, papers that are someone else. Names the rules cannot settle go to the report
(data/journals/authors-report.json), for a person to look at.

The id of a page is the name in pinyin and a check of the name ("jiang-fuwei-3fa2c1"). It depends on
the name alone, so it does not move when papers are added, in whatever order. When two people of one
name both have a page, the one who had MIN_PAPERS papers first keeps the plain id and the other gets
"-2"; the report says so.

Papers in the overseas journals. Their authors are written in Latin letters, and many scholars
share a pinyin spelling ("Tao Li"), so a paper there is given to a person only when the name is the
person's name in pinyin and the institution OpenAlex names for that author is one of the person's
(institutions.yaml: 厦门大学 = Xiamen University). Spelling alone is listed in the report, not linked.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

import yaml

from . import collect

AUTHORS_FILE = collect.DATA_DIR / "authors.json"
REPORT_FILE = collect.DATA_DIR / "authors-report.json"
NOTES_FILE = Path(__file__).with_name("authors.yaml")
PINYIN_FILE = Path(__file__).with_name("pinyin.txt")
INSTITUTIONS_FILE = Path(__file__).with_name("institutions.yaml")
MIN_PAPERS = 3


# ---------- institutions ----------

# A later part of an institution line is an organisation of its own only when it reads like one
# ("…/中国农业银行成都分行"); otherwise it is a school or a centre of the first ("…/王亚南经济研究院").
_OWN = re.compile(r"大学|银行|公司|科学院")
_UNIVERSITY = re.compile(r"^(.*?大学)(?:[（(]([^）)]{1,8})[）)])?")
_OTHER = re.compile(r"^(.*?(?:科学院|银行|研究院|学院|公司|委员会|研究所|管理局|交易所|学会|协会|杂志社|政府|研究室|基金|中心|部|局))")
_COUNTRY = re.compile(r"^(?:英国|美国|澳大利亚|加拿大|新加坡|日本|德国|法国|荷兰|瑞士|韩国)(?=.+大学)")


def _institution(part: str) -> str:
    part = _COUNTRY.sub("", part.strip())
    m = _UNIVERSITY.match(part)
    if m:   # a campus that is a university of its own keeps its bracket: 香港中文大学（深圳）
        return m.group(1) + (f"（{m.group(2)}）" if m.group(2) else "")
    m = _OTHER.match(part)
    return m.group(1) if m else part


def institutions(org: str) -> List[str]:
    """The universities and organisations an institution line names, the first one first:
    "厦门大学宏观经济研究中心/经济学院/王亚南经济研究院" -> ["厦门大学"];
    "西南财经大学金融学院/中国农业银行成都分行" -> ["西南财经大学", "中国农业银行"]. [] for an empty line."""
    org = re.split(r"[;；]", re.sub(r"\s+", "", org or ""))[0].rstrip("。.")
    out: List[str] = []
    for i, part in enumerate(p for p in re.split(r"[/、,，]", org) if p):
        if "@" in part or (i and not _OWN.search(part)):
            continue
        name = _institution(part)
        if name and name not in out:
            out.append(name)
    return out


# ---------- pinyin ----------

# Other readings of a character in a name, the usual one first; the first is used in a page's id,
# all of them when a name is compared with a Latin spelling. pinyin.txt has one reading a character.
READINGS = {
    "长": ("chang", "zhang"), "晟": ("sheng", "cheng"), "乐": ("le", "yue"), "重": ("zhong", "chong"), "朝": ("chao", "zhao"),
    "行": ("xing", "hang"), "茜": ("qian", "xi"), "柏": ("bai", "bo"), "薄": ("bo", "bao"), "厦": ("xia", "sha"),
    "都": ("du", "dou"), "靓": ("liang", "jing"), "蔚": ("wei", "yu"), "颉": ("jie", "xie"), "莎": ("sha", "suo"),
    "藏": ("zang", "cang"), "盖": ("gai", "ge"), "曾": ("zeng", "ceng"), "单": ("dan", "shan"), "解": ("jie", "xie"),
    "仇": ("chou", "qiu"), "查": ("cha", "zha"), "翟": ("zhai", "di"), "覃": ("qin", "tan"), "朴": ("pu", "piao"),
    "区": ("qu", "ou"), "缪": ("miao", "mou", "miu"), "郇": ("xun", "huan"), "召": ("zhao", "shao"), "折": ("zhe", "she"),
    "卜": ("bu", "bo"), "种": ("zhong", "chong"), "员": ("yuan", "yun"), "秘": ("mi", "bi"), "传": ("chuan", "zhuan"),
}
# A character read differently as a family name.
SURNAMES = {"曾": "zeng", "单": "shan", "解": "xie", "仇": "qiu", "查": "zha", "翟": "zhai", "覃": "qin", "朴": "piao", "区": "ou",
            "乐": "yue", "缪": "miao", "郇": "xun", "召": "shao", "折": "she", "卜": "bu", "种": "chong", "员": "yun", "秘": "bi",
            "盖": "ge", "藏": "zang", "都": "du"}
# lü and nü: pinyin.txt has them as lu and nu; names are also spelled Lyu and Lv.
_UMLAUT = {"lu": ("lyu", "lv", "lu"), "nu": ("nyu", "nv", "nu")}
_UMLAUT_CHARS = set("吕侣旅铝履屡缕虑滤律绿氯驴闾榈女")
COMPOUND_SURNAMES = ("欧阳", "司马", "上官", "诸葛", "东方", "皇甫", "尉迟", "公孙", "慕容", "令狐", "端木", "夏侯", "司徒", "长孙", "宇文",
                     "轩辕", "独孤", "南宫", "澹台", "濮阳", "淳于", "申屠", "闻人", "呼延", "赫连", "钟离")

_pinyin_cache: Optional[Dict[str, str]] = None


def pinyin_table(file: Path = PINYIN_FILE) -> Dict[str, str]:
    global _pinyin_cache
    if _pinyin_cache is None or file != PINYIN_FILE:
        table: Dict[str, str] = {}
        for line in file.read_text(encoding="utf-8").splitlines():
            if line and not line.startswith("#"):
                syllable, _, chars = line.partition(" ")
                table.update((c, syllable) for c in chars.strip())
        if file != PINYIN_FILE:
            return table
        _pinyin_cache = table
    return _pinyin_cache


def _readings(char: str, surname: bool = False) -> Tuple[str, ...]:
    """Every reading of one character, the one used in an id first; () for a character not in the table."""
    base = pinyin_table().get(char)
    if not base:
        return ()
    out = list(READINGS.get(char, (base,)))
    if char in _UMLAUT_CHARS and base in _UMLAUT:
        out = list(_UMLAUT[base])
    if surname and char in SURNAMES:
        out = [SURNAMES[char]] + [r for r in out if r != SURNAMES[char]]
    return tuple(out)


def split_name(name: str) -> Tuple[str, str]:
    """(family name, given name) of a Chinese name; ("", "") for anything else."""
    if not re.fullmatch(r"[一-鿿]{2,4}", name):
        return "", ""
    cut = 2 if len(name) > 2 and name[:2] in COMPOUND_SURNAMES else 1
    return name[:cut], name[cut:]


def _spell(chars: str, surname: bool) -> List[str]:
    """Every spelling of a run of characters; [] when one of them is not in the table."""
    out = [""]
    for i, char in enumerate(chars):
        readings = _readings(char, surname and i == 0)
        if not readings:
            return []
        out = [done + r for done in out for r in readings]
    return out


def name_keys(name: str) -> Set[Tuple[str, str]]:
    """The (family, given) spellings of a Chinese name, every reading counted: 曾乐 ->
    {("zeng", "le"), ("zeng", "yue"), ("ceng", "le"), ("ceng", "yue")}. Empty for a name that is
    not Chinese or has a character the table does not know."""
    family, given = split_name(name)
    if not family:
        return set()
    return {(f, g) for f in _spell(family, True) for g in _spell(given, False)}


def pinyin_name(name: str) -> Tuple[str, str]:
    """(family, given) in the usual reading: 姜富伟 -> ("jiang", "fuwei"); ("", "") when not known."""
    family, given = split_name(name)
    f, g = (_spell(family, True) or [""])[0], (_spell(given, False) or [""])[0]
    return (f, g) if f and g else ("", "")


def latin_key(name: str) -> Optional[Tuple[str, str]]:
    """(family, given) of a name in Latin letters as the overseas journals print it, family name last:
    "FUWEI JIANG", "Xintong (Eunice) Zhan" and "Guo-Fu Zhou" -> ("jiang", "fuwei"), ("zhan", "xintong"),
    ("zhou", "guofu"). Initials and bracketed names are left out; None for a single word."""
    plain = "".join(c for c in unicodedata.normalize("NFKD", name) if not unicodedata.combining(c))
    plain = re.sub(r"\([^)]*\)|\"[^\"]*\"|“[^”]*”|'[^']*'", " ", plain)
    words = [w for w in re.split(r"[\s,]+", plain.strip()) if w and not re.fullmatch(r"[A-Za-z]\.?", w)]
    if len(words) < 2:
        return None
    letters = lambda s: re.sub(r"[^a-z]", "", s.lower())
    family, given = letters(words[-1]), letters("".join(words[:-1]))
    return (family, given) if family and given else None


def page_id(name: str) -> str:
    """The id of the page of the person of this name: "jiang-fuwei-3fa2c1". The name alone decides it."""
    check = hashlib.sha1(f"author:{name}".encode("utf-8")).hexdigest()
    family, given = pinyin_name(name)
    if family:
        return f"{family}-{given}-{check[:6]}"
    words = re.findall(r"[a-z0-9]+", "".join(c for c in unicodedata.normalize("NFKD", name) if c.isascii()).lower())
    return f"{'-'.join(words)[:40]}-{check[:6]}" if words and not re.search(r"[一-鿿]", name) else f"au-{check[:8]}"


# ---------- what was looked up by hand (authors.yaml) ----------

def load_notes(file: Path = NOTES_FILE) -> Dict[str, Dict[str, Any]]:
    """authors.yaml as name -> {orgs: {paper id: institution}, same: [[key, …], …], different: [[[key, …], …], …]}.
    A key is an institution as institutions() gives it, or a paper's id or address. Entries of one
    name add up. What else an entry holds (finding, sources, checked) is for the reader."""
    if not file.exists():
        return {}
    people = (yaml.safe_load(file.read_text(encoding="utf-8")) or {}).get("people") or []
    out: Dict[str, Dict[str, Any]] = {}
    for entry in people:
        name = re.sub(r"\s+", "", str(entry.get("name") or ""))
        if not name:
            continue
        note = out.setdefault(name, {"orgs": {}, "same": [], "different": []})
        note["orgs"].update({_paper_key(k): str(v) for k, v in (entry.get("orgs") or {}).items()})
        if entry.get("same"):
            groups = entry["same"] if isinstance(entry["same"][0], list) else [entry["same"]]
            note["same"].extend([[str(k) for k in g] for g in groups])
        if entry.get("different"):
            note["different"].append([[str(k) for k in (g if isinstance(g, list) else [g])] for g in entry["different"]])
    return out


def _paper_key(key: Any) -> str:
    """A paper named in authors.yaml by its id ("url:http://…", "doi:10.…") or by its address or DOI alone."""
    key = str(key).strip()
    if key.startswith(("url:", "doi:")):
        return key
    return f"url:{key}" if re.match(r"https?://", key) else f"doi:{key}" if key.startswith("10.") else key


def _matches(mention: Dict[str, Any], key: str) -> bool:
    return key in mention["insts"] or _paper_key(key) == mention["paper"]


# ---------- one name's papers -> people ----------

def mentions_by_name(papers: Sequence[Dict[str, Any]], notes: Dict[str, Dict[str, Any]]) -> Dict[str, List[Dict[str, Any]]]:
    """name -> every place the name stands among a paper's authors, oldest first: {paper (the item's
    id), p (its slug), pos, date, src, title, org, insts, co (the other authors' names)}."""
    out: Dict[str, List[Dict[str, Any]]] = {}
    for paper in papers:
        names = [re.sub(r"\s+", "", a) if re.search(r"[一-鿿]", a) else a.strip() for a in paper.get("authors") or []]
        orgs = paper.get("orgs") or []
        seen = set()
        for pos, name in enumerate(names):
            if not name or name in seen:
                continue
            seen.add(name)
            org = (notes.get(name, {}).get("orgs") or {}).get(paper["id"]) or (orgs[pos] if pos < len(orgs) else "") or ""
            out.setdefault(name, []).append({
                "paper": paper["id"], "p": paper["p"], "pos": pos, "date": paper["date"], "src": paper["src"], "title": paper["title"],
                "org": org, "insts": institutions(org), "co": [n for n in names if n and n != name]})
    for rows in out.values():
        rows.sort(key=lambda m: (m["date"], m["paper"]))
    return out


def people_of_name(rows: List[Dict[str, Any]], note: Optional[Dict[str, Any]] = None) -> List[List[Dict[str, Any]]]:
    """The mentions of one name as people: lists of mentions, each list one person, in the order of
    their first paper. `note` is the name's entry of authors.yaml."""
    note = note or {"same": [], "different": []}
    parent = list(range(len(rows)))
    # For each "different" entry, which of its groups a mention belongs to (-1: none of them).
    labels = [[next((g for g, keys in enumerate(spec) if any(_matches(m, k) for k in keys)), -1) for spec in note["different"]] for m in rows]
    held = [[{label} - {-1} for label in labels[i]] for i in range(len(rows))]

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def join(i: int, j: int) -> None:
        a, b = find(i), find(j)
        if a == b:
            return
        merged = [held[a][s] | held[b][s] for s in range(len(note["different"]))]
        if any(len(groups) > 1 for groups in merged):   # authors.yaml says these are two people
            return
        a, b = min(a, b), max(a, b)
        parent[b] = a
        held[a] = merged

    pairs = [(i, j) for j in range(len(rows)) for i in range(j)]
    for keys in note["same"]:                       # what was looked up comes first
        told = [i for i, m in enumerate(rows) if any(_matches(m, k) for k in keys)]
        for i in told[1:]:
            join(told[0], i)
    for i, j in pairs:                              # the same university or organisation
        if set(rows[i]["insts"]) & set(rows[j]["insts"]):
            join(i, j)
    for i, j in pairs:                              # a shared co-author
        if set(rows[i]["co"]) & set(rows[j]["co"]):
            join(i, j)
    groups: Dict[int, List[Dict[str, Any]]] = {}
    for i, m in enumerate(rows):
        groups.setdefault(find(i), []).append(m)
    return [groups[k] for k in sorted(groups)]


def told_apart(a: List[Dict[str, Any]], b: List[Dict[str, Any]], note: Optional[Dict[str, Any]]) -> bool:
    """Whether authors.yaml says these two people of one name are different people."""
    for spec in (note or {}).get("different", []):
        group = lambda person: {g for g, keys in enumerate(spec) if any(_matches(m, k) for m in person for k in keys)}
        ga, gb = group(a), group(b)
        if ga and gb and not ga & gb:
            return True
    return False


def _reached(person: List[Dict[str, Any]], least: int) -> Tuple[str, str]:
    """When the person had `least` papers: the date and id of that paper."""
    return person[least - 1]["date"], person[least - 1]["paper"]


# ---------- the overseas journals ----------

def _plain(text: str) -> str:
    return re.sub(r"^the ", "", re.sub(r"[^a-z0-9 ]", "", unicodedata.normalize("NFKD", text).lower().replace("’", "'")).strip())


def load_institutions(file: Path = INSTITUTIONS_FILE) -> Dict[str, List[str]]:
    """Chinese name of a university -> the ways the overseas journals' data writes it, the usual one first."""
    rows = (yaml.safe_load(file.read_text(encoding="utf-8")) or {}).get("institutions") or [] if file.exists() else []
    return {row["zh"]: [str(name) for name in row.get("en") or []] for row in rows}


def latin_mentions(papers: Sequence[Dict[str, Any]]) -> Dict[Tuple[str, str], List[Dict[str, Any]]]:
    out: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}
    for paper in papers:
        orgs = paper.get("orgs") or []
        for pos, name in enumerate(paper.get("authors") or []):
            key = latin_key(name)
            if key:
                org = orgs[pos] if pos < len(orgs) else ""
                out.setdefault(key, []).append({"p": paper["p"], "pos": pos, "date": paper["date"], "name": name, "org": org,
                                                "insts": {_plain(part) for part in org.split(" / ") if part.strip()}})
    return out


# ---------- everything ----------

def _display_latin(name: str) -> str:
    return name if re.search(r"[a-z]", name) else name.title()


def build(papers: Sequence[Dict[str, Any]], journals: Sequence[Dict[str, Any]], notes: Optional[Dict[str, Dict[str, Any]]] = None,
          names: Optional[Dict[str, List[str]]] = None, least: int = MIN_PAPERS) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """(authors.json, authors-report.json) for the papers on the site. `papers` are items of
    items.json, each with `p`, the slug of its page; `journals` is sources.yaml."""
    from . import names_en   # it reads this module's pinyin
    notes = load_notes() if notes is None else notes
    names = load_institutions() if names is None else names
    domestic = {j["id"] for j in journals if j.get("group") == "domestic"}
    mentions = mentions_by_name([p for p in papers if p["src"] in domestic], notes)
    abroad = latin_mentions([p for p in papers if p["src"] not in domestic])

    people: Dict[str, List[Dict[str, Any]]] = {}      # id -> the person's mentions
    owner: Dict[Tuple[str, str], str] = {}            # (paper id, name) -> id of the person's page
    name_of: Dict[str, str] = {}
    unsure, numbered = [], []
    for name in sorted(mentions):
        rows = mentions[name]
        if len(rows) < least:
            continue
        persons = people_of_name(rows, notes.get(name))
        with_page = sorted((p for p in persons if len(p) >= least), key=lambda p: _reached(p, least))
        ids = {}
        for k, person in enumerate(with_page):
            pid = page_id(name) + (f"-{k + 1}" if k else "")
            ids[id(person)] = pid
            people[pid], name_of[pid] = person, name
            owner.update({(m["paper"], name): pid for m in person})
        if len(with_page) > 1:
            numbered.append({"name": name, "ids": [ids[id(p)] for p in with_page]})
        # Not settled: two people of the name whom neither the rules nor authors.yaml tell apart for certain.
        open_pairs = any(not told_apart(a, b, notes.get(name)) for i, a in enumerate(persons) for b in persons[:i])
        if len(persons) > 1 and open_pairs:
            unsure.append({"name": name, "papers": len(rows), "groups": [
                {"page": ids.get(id(p), ""), "papers": [{"id": m["paper"], "date": m["date"], "src": m["src"], "title": m["title"],
                                                          "org": m["org"], "with": m["co"]} for m in p]}
                for p in sorted(persons, key=lambda p: -len(p))]})

    out, maybe = [], []
    for pid, person in people.items():
        name = name_of[pid]
        # Where the person has worked, as the papers say, the latest first.
        places: Dict[str, Dict[str, str]] = {}
        for m in person:
            if m["insts"]:
                place = places.setdefault(m["insts"][0], {"n": m["insts"][0], "a": m["date"], **({"e": names[m["insts"][0]][0]} if names.get(m["insts"][0]) else {})})
                line = m["org"].rstrip("。.")
                place.update(o=line, b=m["date"], **({"oe": names_en.org_en(line)} if names_en.org_en(line) else {}))
        partners: Dict[str, int] = {}
        for m in person:
            for other in m["co"]:
                partners[other] = partners.get(other, 0) + 1
        # The page of a co-author: the person who wrote these papers under that name, when all of them are one person's.
        def partner_page(other: str) -> str:
            pages = {owner.get((m["paper"], other), "") for m in person if other in m["co"]}
            return pages.pop() if len(pages) == 1 else ""
        mine = {inst for m in person for inst in m["insts"]}
        mine_latin = {_plain(latin) for inst in mine for latin in names.get(inst, [])}
        linked, spelled = [], []
        for key in sorted(name_keys(name)):
            for m in abroad.get(key, []):
                (linked if m["insts"] & mine_latin else spelled).append(m)
        linked.sort(key=lambda m: (m["date"], m["p"]), reverse=True)
        if spelled:
            maybe.append({"name": name, "page": pid, "at": sorted(mine), "papers": [{"p": m["p"], "name": m["name"], "org": m["org"]} for m in spelled]})
        latin = _display_latin(linked[0]["name"]) if linked else names_en.name_en(name)
        out.append({
            "id": pid, "name": name, **({"en": latin} if latin else {}),
            "orgs": sorted(places.values(), key=lambda x: (x["b"], x["a"]), reverse=True),
            "papers": [[m["p"], m["pos"]] for m in sorted(person, key=lambda m: (m["date"], m["paper"]), reverse=True)],
            "co": [[other, n, partner_page(other), names_en.name_en(other)] for other, n in sorted(partners.items(), key=lambda x: (-x[1], x[0]))],
            **({"abroad": [[m["p"], m["pos"]] for m in linked]} if linked else {}),
        })
    # A co-author who has a page is written there and here the same way.
    latin_of = {p["id"]: p.get("en", "") for p in out}
    for p in out:
        p["co"] = [[other, n, page, latin_of.get(page) or en] for other, n, page, en in p["co"]]
    out.sort(key=lambda p: (-len(p["papers"]), p["id"]))
    generated = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    report = {"generated": generated, "least": least, "pages": len(out),
              "names": sum(1 for rows in mentions.values() if len(rows) >= least),
              "unsure": unsure, "numbered": numbered, "abroad_same_spelling": maybe}
    return {"generated": generated, "least": least, "people": out}, report


def write(papers: Sequence[Dict[str, Any]], journals: Sequence[Dict[str, Any]]) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    data, report = build(papers, journals)
    AUTHORS_FILE.parent.mkdir(parents=True, exist_ok=True)
    AUTHORS_FILE.write_text(json.dumps(data, ensure_ascii=False) + "\n", encoding="utf-8")
    REPORT_FILE.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return data, report


def summary(data: Dict[str, Any], report: Dict[str, Any]) -> List[str]:
    lines = [f"authors.json: {len(data['people'])} authors with a page (at least {data['least']} papers in the Chinese journals), "
             f"{sum(1 for p in data['people'] if p.get('abroad'))} with papers in the overseas journals too; "
             f"{report['names']} names have {data['least']} papers or more"]
    if report["unsure"]:
        lines.append(f"- {len(report['unsure'])} names the rules cannot settle (authors-report.json): " + "、".join(u["name"] for u in report["unsure"][:40]))
    if report["numbered"]:
        lines.append("- two people of one name both have a page: " + "、".join(n["name"] for n in report["numbered"]))
    return lines


def main(argv: Optional[List[str]] = None) -> int:
    from . import site_data
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.parse_args(argv)
    store, journals = collect.load_store(), collect.load_sources()
    site = site_data.build(store, journals, datetime.now(timezone.utc).date())
    print("\n".join(summary(*write(site_data.shown_papers(store, site), journals))))
    return 0


if __name__ == "__main__":
    sys.exit(main())
