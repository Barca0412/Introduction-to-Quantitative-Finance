"""Finance-scholar tags for the journal papers: field, method, data, region, theory, named datasets.

    python -m scripts.journals.tag --abstracts [--only jf,jryj] [--ids FILE]
    python -m scripts.journals.tag --export DIR [--batch 25] [--ids FILE] [--data-notes]
    python -m scripts.journals.tag --import DIR [--by NAME]
    python -m scripts.journals.tag --sheet FILE.csv [--ids FILE]

The vocabulary is scripts/journals/tags.yaml: the instructions, the checks and the names the page
shows all come from it. The same vocabulary serves Chinese and English papers.

Papers already on the site have lost their abstract (describe.py deletes it), so tagging them is a
one-off in three steps:
  --abstracts  fetch the abstracts again (Crossref and OpenAlex for overseas journals, the article
               page for Magtech journals) into data/journals/abstracts.json, a working file that is
               never published; delete it when the tagging is done;
  --export     write the papers still without tags as DIR/batch_NNN.json (instructions + papers),
               for another model to answer without the API, e.g. agents in a Claude Code session;
               each answer goes to DIR/answer_NNN.json as {"answers": [{"id": …, "title": …, …}]};
  --import     check every answer (validate) and keep the good ones in items.json as item["tags"];
               what was rejected and why goes to DIR/rejected.json and stays to do.
--sheet writes a table for people to check the tags by hand (one row per paper, a column to correct).

Besides the data ids (which kind of data, for the filter), a paper gets a data description
(data_zh / data_en): one sentence saying which sample, which period and which source, as far as the
title and abstract state them, and "" when they state none. Papers tagged before the description
existed get it on its own: --export DIR --data-notes writes batches that ask only for it, and
--import adds the answers to the tags the papers already have.

What validate() enforces: every id is in the vocabulary; the answer repeats the paper's title (so an
answer cannot land on the wrong paper); every dataset name and the new-data quote are written in the
title or abstract; a paper without an abstract keeps only its field; every number in the data
description, and every Latin name where the languages allow the check, is written in the title or
abstract, so a period or a database cannot be made up.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import yaml

from . import collect

TAGS_FILE = Path(__file__).with_name("tags.yaml")
ABSTRACTS_FILE = collect.DATA_DIR / "abstracts.json"
# group in tags.yaml -> (key in the answer and in item["tags"], fewest, most, ids that must stand alone)
GROUPS = {
    "fields": ("fields", 1, 2, ("other",)),
    "methods": ("methods", 1, 3, ("empirical-unstated",)),
    "data": ("data", 1, 3, ("none", "unstated")),
    "regions": ("regions", 1, 2, ("none",)),
}
THEORY_ZH_MAX = 20
THEORY_EN_MAX = 60
DATASETS_MAX = 5
NAME_MAX = 40
QUOTE_MAX = 80
DATA_ZH_MAX = 70
DATA_EN_MAX = 260
# What to write as the data description; the same words in the full instructions and in the
# batches that ask only for the description.
DATA_NOTE_FORMAT = """  "data_zh": "which data the paper uses, in Chinese, one phrase or sentence of at most 60 characters: the sample (which firms, funds, loans, households, countries, markets), then the period, then the source; \\"\\" when the title and abstract say nothing about the data",
  "data_en": "the same in English, at most 30 words; \\"\\" when data_zh is empty\""""
DATA_NOTE_RULES = [
    "data_zh / data_en describe the data only, never the findings. Start with the sample itself (\"2015—2021 年沪深 A 股上市公司\", "
    "\"US syndicated loans from DealScan, 1990–2020\"), not with \"本文使用\" or \"The paper uses\".",
    "Write only what the title or abstract states. Never add a period, a sample size or a database because papers of this kind "
    "usually have one: copy years, counts and database names as they are written, and leave out whichever of sample, period and "
    "source is not stated.",
    "A pure theory paper, or an abstract that says nothing concrete about its data: \"\" for both.",
]
EMPTY_WORDS = {"", "无", "没有", "未提及", "未说明", "不适用", "none", "n/a", "na", "null", "-", "—", "not stated", "not applicable"}


class TagError(ValueError):
    """The answer breaks a rule; the message says which."""


@lru_cache(maxsize=None)
def vocab(path: Path = TAGS_FILE) -> Dict[str, Any]:
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    for group in GROUPS:
        ids = [x["id"] for x in data[group]]
        if len(ids) != len(set(ids)):
            raise ValueError(f"tags.yaml: duplicate ids in {group}")
        for x in data[group]:
            if not all(x.get(k) for k in ("zh", "label_en", "en")):
                raise ValueError(f"tags.yaml {group}.{x['id']}: zh, label_en and en are required")
    return data


def language(item: Dict[str, Any]) -> str:
    """zh for a paper with a Chinese title, else en."""
    return "zh" if re.search(r"[一-鿿]", item.get("title") or "") else "en"


def instructions(v: Optional[Dict[str, Any]] = None) -> str:
    """How to tag one paper: the answer format, the allowed ids and the rules."""
    v = v or vocab()

    def options(group: str) -> str:
        return "\n".join(f"  {x['id']} = {x['en']}" for x in v[group])

    return f"""Tag each paper the way a finance or economics scholar would look for it. Papers are in English or in
Chinese; the ids are the same for both. For every paper return one JSON object:
{{
  "id": "the paper's id, copied",
  "title": "the paper's title, copied exactly",
  "fields": ["one or two field ids: what the paper is about"],
  "methods": ["one to three method ids: how it gets its results"],
  "data": ["one to three data ids: what kind of data it uses"],
  "regions": ["one or two region ids: where the setting or sample is"],
  "theory_zh": "the theory or hypothesis the paper builds on, in Chinese, at most {THEORY_ZH_MAX} characters; \\"\\" when none is named",
  "theory_en": "the same in English, at most 6 words; \\"\\" when theory_zh is empty",
  "datasets": ["names of databases or data sources written in the title or abstract, copied exactly; [] when none"],
  "new_data": "words copied from the abstract saying the data are hand-collected, new or proprietary; \\"\\" otherwise",
{DATA_NOTE_FORMAT}
}}

fields:
{options('fields')}

methods:
{options('methods')}

data:
{options('data')}

regions:
{options('regions')}

Rules:
""" + "\n".join(f"- {rule}" for rule in [*v["rules"], *DATA_NOTE_RULES]) + """
- A paper with no abstract: give fields from the title, and leave methods, data, regions and datasets as [] and every text as "".
- Order each list with the most important id first."""


def prompt(item: Dict[str, Any], journal_name: str, abstract: str) -> str:
    """One paper, for a model called through the API."""
    return f"""{instructions()}

Paper
id: {item['id']}
Journal: {journal_name} ({'Chinese-language' if language(item) == 'zh' else 'English-language'})
Title: {item['title']}
Abstract: {abstract or '(none)'}"""


def _squash(text: str) -> str:
    """For checking that words are written in the source: lower case, no spaces."""
    return re.sub(r"\s+", "", text or "").casefold()


def _letters(text: str) -> str:
    """Letters, digits and Chinese characters only, lower case: for comparing titles."""
    return re.sub(r"[^0-9a-z一-鿿]", "", (text or "").casefold())


def same_title(given: Any, title: str) -> bool:
    a, b = _letters(str(given or "")), _letters(title)
    return bool(a) and (a == b or (len(a) >= 25 and a[:25] == b[:25]))


def _text(raw: Dict[str, Any], key: str) -> str:
    value = str(raw.get(key) or "").strip().strip("。.")
    return "" if value.casefold() in EMPTY_WORDS else value


def _ids(raw: Dict[str, Any], group: str, v: Dict[str, Any]) -> List[str]:
    key, fewest, most, alone = GROUPS[group]
    allowed = {x["id"] for x in v[group]}
    given = raw.get(key)
    if not isinstance(given, list):
        raise TagError(f"{key} must be a list")
    bad = [str(x) for x in given if x not in allowed]
    if bad:
        raise TagError(f"{key}: not in the list: {', '.join(bad)}")
    picked = list(dict.fromkeys(given))
    if not fewest <= len(picked) <= most:
        raise TagError(f"{key}: give {fewest} to {most} ids, not {len(picked)}")
    if len(picked) > 1 and any(x in alone for x in picked):
        raise TagError(f"{key}: {' / '.join(alone)} must stand alone")
    return picked


_UNITS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
          "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
_TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]


def _spelled_numbers(text: str) -> set:
    """Numbers an English text writes as words ("twenty-five countries" -> {"25"}), 1 to 99: the
    Chinese description may then say "25 个国家" instead of carrying the English words over."""
    found = set()
    pattern = rf"\b(?:({'|'.join(_TENS)})(?:[-\s]({'|'.join(_UNITS[:9])}))?|({'|'.join(_UNITS)}))\b"
    for tens, unit, small in re.findall(pattern, text.lower().replace("‐", "-")):
        found.add(str((_TENS.index(tens) + 2) * 10 + (_UNITS.index(unit) + 1 if unit else 0)) if tens else str(_UNITS.index(small) + 1))
    return found


def data_note(raw: Dict[str, Any], item: Dict[str, Any], abstract: str) -> Dict[str, str]:
    """{"data_zh": …, "data_en": …} to store (both "" when the abstract says nothing), or TagError.

    The description may only say what the title and abstract say. What can be checked by machine is:
    every number in it (years, sample sizes) is written there (in digits, or as English words up to
    ninety-nine), and so is every Latin name in the
    Chinese text (CRSP, DealScan) and, for an English paper, every all-capitals name in the English text.
    """
    zh, en = _text(raw, "data_zh"), _text(raw, "data_en")
    if bool(zh) != bool(en):
        raise TagError("data_zh and data_en: give both or neither")
    if len(zh) > DATA_ZH_MAX or len(en) > DATA_EN_MAX:
        raise TagError("the data description is too long: at most 60 Chinese characters / 30 English words")
    source = _squash(f"{item['title']} {abstract}").replace(",", "").replace("，", "")
    spelled = _spelled_numbers(f"{item['title']} {abstract}")
    for text in (zh, en):
        numbers = [n.replace(",", "") for n in re.findall(r"\d[\d,]*", text)]
        missing = [n for n in numbers if n not in source and n not in spelled]
        if missing:
            raise TagError(f"data description: numbers not written in the title or abstract: {', '.join(missing)}")
    names = re.findall(r"[A-Za-z][A-Za-z0-9&'-]+", zh)
    if language(item) == "en":
        names += re.findall(r"\b[A-Z][A-Z0-9&]{2,}\b", en)
    missing = [n for n in dict.fromkeys(names) if _squash(n) not in source]
    if missing:
        raise TagError(f"data description: names not written in the title or abstract: {', '.join(missing)}")
    return {"data_zh": zh, "data_en": en}


def validate(raw: Any, item: Dict[str, Any], abstract: str, v: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """The tags to store for `item`, or TagError."""
    v = v or vocab()
    if not isinstance(raw, dict):
        raise TagError("the answer is not a JSON object")
    if not same_title(raw.get("title"), item["title"]):
        raise TagError("title does not match the paper with this id")
    out: Dict[str, Any] = {"v": v["version"], "fields": _ids(raw, "fields", v)}
    if not abstract:
        return out  # only what the title can carry
    out["methods"] = _ids(raw, "methods", v)
    if not all(m in ("theory", "review") for m in out["methods"]):
        blank = {}
    else:  # a pure theory paper or a review answered with empty lists: that is "none", not a missing answer
        blank = {key: ["none"] for key in ("data", "regions") if raw.get(key) == []}
    for group in ("data", "regions"):
        out[GROUPS[group][0]] = _ids({**raw, **blank}, group, v)
    # A paper without data cannot have run a regression. Papers ABOUT a method (field econometrics) are
    # exempt: "a new difference-in-differences estimator" is theory + did with no data.
    if ("none" in out["data"] and "econometrics" not in out["fields"]
            and any(m not in ("theory", "review", "quantitative-model") for m in out["methods"])):
        raise TagError("data is none (pure theory) but methods name an empirical method")
    theory_zh, theory_en = _text(raw, "theory_zh"), _text(raw, "theory_en")
    if bool(theory_zh) != bool(theory_en):
        raise TagError("theory_zh and theory_en: give both or neither")
    if len(theory_zh) > THEORY_ZH_MAX + 4 or len(theory_en) > THEORY_EN_MAX:
        raise TagError(f"theory is too long: at most {THEORY_ZH_MAX} Chinese characters / 6 English words")
    if theory_zh:
        out["theory_zh"], out["theory_en"] = theory_zh, theory_en
    source = _squash(f"{item['title']} {abstract}")
    names = raw.get("datasets") or []
    if not isinstance(names, list):
        raise TagError("datasets must be a list")
    names = list(dict.fromkeys(str(n).strip() for n in names if str(n).strip().casefold() not in EMPTY_WORDS))
    if len(names) > DATASETS_MAX or any(len(n) > NAME_MAX for n in names):
        raise TagError(f"datasets: at most {DATASETS_MAX} names of at most {NAME_MAX} characters")
    missing = [n for n in names if _squash(n) not in source]
    if missing:
        raise TagError(f"datasets not written in the title or abstract: {', '.join(missing)}")
    if names:
        out["datasets"] = names
    quote = _text(raw, "new_data")
    if quote:
        if len(quote) > QUOTE_MAX or _squash(quote) not in source:
            raise TagError("new_data must be words copied from the abstract (at most 80 characters)")
        out["new_data"] = quote
    if "data_zh" in raw:  # answers from before the description existed stay valid; the paper then still needs one
        out.update(data_note(raw, item, abstract))
    return out


# --------------------------------------------------------------------------
# Abstracts for papers already described (a working file, never published)
# --------------------------------------------------------------------------

def load_abstracts(path: Path = ABSTRACTS_FILE) -> Dict[str, str]:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def save_abstracts(abstracts: Dict[str, str], path: Path = ABSTRACTS_FILE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(abstracts, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def abstract_of(item: Dict[str, Any], abstracts: Dict[str, str]) -> str:
    return item.get("abstract") or abstracts.get(item["id"], "")


def needs_tags(item: Dict[str, Any], version: str) -> bool:
    return item.get("keep") is True and (item.get("tags") or {}).get("v") != version


def needs_data_note(item: Dict[str, Any], version: str, abstracts: Dict[str, str]) -> bool:
    """Tagged from its abstract in this version, but before the data description existed."""
    tags = item.get("tags") or {}
    return (item.get("keep") is True and tags.get("v") == version and "methods" in tags
            and "data_zh" not in tags and bool(abstract_of(item, abstracts)))


def data_note_instructions() -> str:
    """For papers that already have their tags: only the data description."""
    return f"""Say which data each paper uses, the way a finance or economics scholar would want to know before reading
it: the sample, the period and the source. Papers are in English or in Chinese. For every paper return one JSON object:
{{
  "id": "the paper's id, copied",
  "title": "the paper's title, copied exactly",
{DATA_NOTE_FORMAT}
}}

Rules:
""" + "\n".join(f"- {rule}" for rule in DATA_NOTE_RULES)


def fetch_abstracts(items: List[Dict[str, Any]], journals: Dict[str, Dict[str, Any]], abstracts: Dict[str, str],
                    days: int = 400, http: Callable = collect._get, wait: Callable = time.sleep) -> Dict[str, int]:
    """Abstracts for `items` that have none yet -> `abstracts` (by paper id). Per journal: found / wanted."""
    todo = [it for it in items if not abstract_of(it, abstracts)]
    got: Dict[str, int] = {}
    since = datetime.now(timezone.utc).date() - timedelta(days=days)
    for src in sorted({it["src"] for it in todo}):
        journal, mine = journals.get(src), [it for it in todo if it["src"] == src]
        found = 0
        if journal and journal["kind"] == "crossref":
            # One listing of the journal's year carries every abstract Crossref has; OpenAlex fills the rest.
            records = {r["id"]: r for r in collect.fetch_crossref(journal, since, http)}
            fresh = [records.get(it["id"]) or {"id": it["id"], "doi": it.get("doi", ""), "abstract": ""} for it in mine]
            collect.openalex_abstracts(fresh, http)
            for record in fresh:
                if record.get("abstract"):
                    abstracts[record["id"]] = record["abstract"]
                    found += 1
        elif journal and journal["kind"] == "magtech":
            for it in mine:
                wait(collect.DELAY)
                try:
                    response = http(it["url"], collect.BROWSER_UA)
                    response.encoding = response.apparent_encoding or "utf-8"
                    record = collect.magtech_article(response.text, it["url"], src)
                except Exception:
                    continue
                if record and record.get("abstract"):
                    abstracts[it["id"]] = record["abstract"]
                    found += 1
        got[src] = found
        print(f"- {src}: {found} of {len(mine)} abstracts", flush=True)
    return got


# --------------------------------------------------------------------------
# Batches for another model, and its answers
# --------------------------------------------------------------------------

def export_batches(items: List[Dict[str, Any]], names: Dict[str, str], abstracts: Dict[str, str], directory: Path,
                   size: int = 25, notes_only: bool = False) -> int:
    """DIR/batch_NNN.json for `items`; with notes_only the batches ask only for the data description."""
    directory.mkdir(parents=True, exist_ok=True)
    n = 0
    for start in range(0, len(items), size):
        n += 1
        papers = [{"id": it["id"], "journal": names.get(it["src"], it["src"]),
                   "language": "Chinese-language journal" if language(it) == "zh" else "English-language journal",
                   "title": it["title"], "abstract": abstract_of(it, abstracts)} for it in items[start:start + size]]
        (directory / f"batch_{n:03d}.json").write_text(json.dumps(
            {"instructions": data_note_instructions() if notes_only else instructions(), "answer_file": f"answer_{n:03d}.json",
             "answer_format": '{"answers": [one object per paper, in the order given]}', "papers": papers},
            ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return n


def import_answers(store: Dict[str, Any], abstracts: Dict[str, str], directory: Path, by: str) -> Dict[str, int]:
    by_id = {it["id"]: it for it in store["items"]}
    got, rejected = {"kept": 0, "rejected": 0, "unknown": 0}, []
    for path in sorted(directory.glob("answer_*.json")):
        try:
            answers = json.loads(path.read_text(encoding="utf-8")).get("answers") or []
        except (ValueError, AttributeError):
            got["rejected"] += 1
            rejected.append({"file": path.name, "why": "not a JSON object with answers"})
            continue
        for raw in answers:
            item = by_id.get(str((raw or {}).get("id", "")))
            if item is None:
                got["unknown"] += 1
                continue
            try:
                if "fields" not in raw and "data_zh" in raw:
                    # Only the data description: added to the tags the paper already has.
                    if not same_title(raw.get("title"), item["title"]):
                        raise TagError("title does not match the paper with this id")
                    if not needs_data_note(item, vocab()["version"], abstracts):
                        raise TagError("a data description alone, for a paper that has no tags yet or already has one")
                    item["tags"].update(data_note(raw, item, abstract_of(item, abstracts)))
                    got["kept"] += 1
                    continue
                tags = validate(raw, item, abstract_of(item, abstracts))
            except TagError as exc:
                got["rejected"] += 1
                rejected.append({"file": path.name, "id": item["id"], "title": item["title"], "why": str(exc), "answer": raw})
                continue
            tags["by"] = by
            item["tags"] = tags
            got["kept"] += 1
    (directory / "rejected.json").write_text(json.dumps(rejected, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return got


# --------------------------------------------------------------------------
# A table for people to check
# --------------------------------------------------------------------------

def labels(group: str, ids: List[str], lang: str = "zh", v: Optional[Dict[str, Any]] = None) -> List[str]:
    names = {x["id"]: x["zh" if lang == "zh" else "label_en"] for x in (v or vocab())[group]}
    return [names.get(i, i) for i in ids]


SHEET_HEAD = ["序号", "期刊", "标题", "一两句概括", "原文链接", "领域", "方法", "数据", "地区", "理论", "点名的数据库",
              "新数据（原文怎么说）", "数据说明（样本、时间、来源）", "哪里不对", "应该改成什么"]


def sheet_rows(items: List[Dict[str, Any]], names: Dict[str, str]) -> List[List[str]]:
    rows = []
    for n, it in enumerate(items, 1):
        t = it.get("tags") or {}
        rows.append([str(n), names.get(it["src"], it["src"]), it["title"], it.get("zh", ""), it["url"]]
                    + ["、".join(labels(g, t.get(GROUPS[g][0], []))) for g in GROUPS]
                    + [t.get("theory_zh", ""), "、".join(t.get("datasets", [])), t.get("new_data", ""), t.get("data_zh", ""), "", ""])
    return rows


def write_sheet(items: List[Dict[str, Any]], names: Dict[str, str], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as f:  # the mark lets Excel and WPS read the Chinese
        writer = csv.writer(f)
        writer.writerow(SHEET_HEAD)
        writer.writerows(sheet_rows(items, names))


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--abstracts", action="store_true")
    parser.add_argument("--export", metavar="DIR")
    parser.add_argument("--import", dest="import_dir", metavar="DIR")
    parser.add_argument("--sheet", metavar="FILE")
    parser.add_argument("--only", default="", help="journal ids, comma separated")
    parser.add_argument("--ids", metavar="FILE", help="a JSON list of paper ids: only these papers")
    parser.add_argument("--batch", type=int, default=25)
    parser.add_argument("--by", default="claude-haiku (agent)")
    parser.add_argument("--data-notes", action="store_true",
                        help="with --export: only the data description, for papers that already have their tags")
    args = parser.parse_args(argv)
    journals = {j["id"]: j for j in collect.load_sources()}
    names = {j["id"]: j["name"] for j in journals.values()}
    store, abstracts, version = collect.load_store(), load_abstracts(), vocab()["version"]
    chosen = store["items"]
    if args.only:
        chosen = [it for it in chosen if it["src"] in set(args.only.split(","))]
    if args.ids:
        order = {pid: n for n, pid in enumerate(json.loads(Path(args.ids).read_text(encoding="utf-8")))}
        chosen = sorted((it for it in chosen if it["id"] in order), key=lambda it: order[it["id"]])
    if args.abstracts:
        fetch_abstracts([it for it in chosen if needs_tags(it, version)], journals, abstracts)
        save_abstracts(abstracts)
        todo = [it for it in chosen if needs_tags(it, version)]
        print(f"abstracts for {sum(1 for it in todo if abstract_of(it, abstracts))} of {len(todo)} papers to tag")
    elif args.export and args.data_notes:
        todo = [it for it in chosen if needs_data_note(it, version, abstracts)]
        n = export_batches(todo, names, abstracts, Path(args.export), args.batch, notes_only=True)
        print(f"{len(todo)} tagged papers without a data description in {n} batches -> {args.export}")
    elif args.export:
        todo = [it for it in chosen if needs_tags(it, version)]
        n = export_batches(todo, names, abstracts, Path(args.export), args.batch)
        print(f"{len(todo)} papers in {n} batches -> {args.export} "
              f"({sum(1 for it in todo if not abstract_of(it, abstracts))} without an abstract: field only)")
    elif args.import_dir:
        got = import_answers(store, abstracts, Path(args.import_dir), args.by)
        collect.save_store(store)
        left = sum(1 for it in chosen if needs_tags(it, version))
        notes = sum(1 for it in chosen if needs_data_note(it, version, abstracts))
        print(f"kept {got['kept']}, rejected {got['rejected']}, unknown ids {got['unknown']}; {left} still to tag, "
              f"{notes} tagged without a data description")
    elif args.sheet:
        tagged = [it for it in chosen if (it.get("tags") or {}).get("v") == version]
        write_sheet(tagged, names, Path(args.sheet))
        print(f"{len(tagged)} papers -> {args.sheet}")
    else:
        parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
