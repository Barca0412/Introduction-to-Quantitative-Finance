"""Who funded a paper and where it was presented, read from what the paper itself prints.

    python -m scripts.journals.recognition --pages FILE.json          funding on 金融研究's article pages
    python -m scripts.journals.recognition --texts 'BATCH/*/index.json' --export DIR [--batch 25]
    python -m scripts.journals.recognition --import DIR [--by NAME]
    python -m scripts.journals.recognition --sheet FILE.md

A Chinese paper prints its grants in a footnote on the first page ("基金项目：国家自然科学基金面上项目
(72673141)", "*本文感谢国家社会科学基金重大项目(23ZDA053)的资助"), and 金融研究 repeats that note on each
article page ("基金资助" there). An overseas paper thanks, in the footnote on its title page or in its
acknowledgements, those who paid for it and the conferences and seminars where it was presented. So:
  --pages   reads 金融研究's note (a file of {id: {"fund": text}} fetched from the article pages);
  --texts   finds, for each paper whose full text a reading batch kept (index.json: id -> text file),
            the note of a Chinese paper (read here, by rule) or the paragraphs of an overseas paper's
            first pages that thank someone (written to DIR for another model, with its instructions);
  --import  checks every answer against those paragraphs and keeps the good ones.
What a paper does not print (prizes given later, reprints, citation rankings, press coverage) comes
from elsewhere and is not read here.

What is kept goes to data/journals/recognition.json: {"v", "papers": {id: {"funding": […], "talks": […],
"awards": […], "from": "page" | "text", "by"}}}. It is kept apart from items.json, which other runs
rewrite. Each entry carries the sentence it was read from ("quote"), copied from the paper: a grant's
number and a meeting's name must be in that sentence, and the sentence in the paper (letters and digits
compared, so line breaks and footnote marks do not matter); anything else is refused and listed in
DIR/rejected.json.
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

import yaml

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
STORE = ROOT / "data" / "journals" / "recognition.json"
VERSION = 1
QUOTE_MAX = 400
SNIPPET_MAX = 6000
ZH_SOURCES = {"jryj", "jmsc", "sj", "cie", "erj", "mwm", "ceq", "tjyj", "jqte", "kjyj"}

FUNDERS = yaml.safe_load((HERE / "funders.yaml").read_text(encoding="utf-8"))
VENUES = yaml.safe_load((HERE / "venues.yaml").read_text(encoding="utf-8"))


def norm(text: Optional[str]) -> str:
    """Letters and digits only, lower case: what two copies of a sentence share whatever the PDF did."""
    return re.sub(r"[^0-9a-z\u4e00-\u9fff]", "", (text or "").lower())


def funder_of(name: str) -> Dict[str, str]:
    """The funder a printed name belongs to and, for the national funds, the level of the grant."""
    for f in FUNDERS:
        if any(re.search(p, name, re.I) for p in f["match"]):
            out = {"funder": f["id"], "funder_zh": f["zh"], "funder_en": f["en"]}
            for pattern, zh, en in f.get("programs") or []:
                if re.search(pattern, name):
                    out.update(level_zh=zh, level_en=en)
                    break
            return out
    return {}


def venue_of(name: str) -> Dict[str, str]:
    for v in VENUES:
        if any(re.search(p, name, re.I) for p in v["match"]):
            return {"venue": v["id"], "venue_zh": v["zh"], "venue_en": v["en"]}
    return {}


# ---- Chinese papers: the grant note ----
NOTE = re.compile(r"(?:基金项目|基金资助)\s*[:：]\s*(.+?)(?=作者简介|收稿日期|通讯作者|通信作者|作者单位|\n\s*\n|$)", re.S)
THANKS = re.compile(r"[*＊]?\s*(?:本文|作者)(?:感谢|受到?|系|是|为|得到)(.{4,600}?)(?:的?(?:资助|支持|阶段性成果|研究成果|成果)[。.;；,，]|$)", re.S)
CODE = re.compile(r"[（(]\s*(?:项目编号|项目批准号|批准号|编号|批准文号|No\.?)?\s*[:：]?\s*((?:[A-Za-z0-9&＆_\-—/ ]{4,30}(?:[、,，;；\s]|和|与|及)*)+)[）)]")
GRANT_WORD = re.compile(r"基金|项目|计划|经费|资金|课题|专项|基地|工程|资助|人才")
PROGRAM_ONLY = re.compile(r"^(?:资助)?(?:重大|重点|面上|青年|一般|专项|后期资助|优秀青年|杰出青年)(?:科学基金)?(?:资助)?项目$")
SPLIT = re.compile(r"[；;]|(?<=[0-9A-Za-z)）])[,，](?=[\u4e00-\u9fff])|、(?=[^（()）]*(?:[（(]|$))|和(?=[\u4e00-\u9fff]{2,}(?:基金|项目|计划|经费|资金))|(?:以及|及|与)(?=[\u4e00-\u9fff]{2,}?(?:基金|项目|计划|经费|资金))")


def grant_note(text: str) -> Optional[str]:
    """The sentence of a Chinese paper's first pages that names its grants, as printed (lines joined)."""
    head = "\f".join(text.split("\f")[:3]) if "\f" in text else text[:12000]
    head = re.sub(r"(?<=[\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff])", "", head)  # "作 者 感 谢" as some PDFs set it
    for pattern in (NOTE, THANKS):
        m = pattern.search(head)
        if m and ("基金" in m.group(0) or "项目" in m.group(0) or "资助" in m.group(0)):
            note = re.sub(r"\s*\n\s*", "", m.group(0)).strip()
            end = re.search(r"[)）]\s*[.。](?!\d)|资助项目\s*[.。]|[。]", note)  # the note ends; body text may follow
            return (note[:end.end()] if end else note)[:QUOTE_MAX]
    return None


def parse_grants(note: str) -> List[Dict[str, str]]:
    """One entry per grant number (or per funder named without a number) in a grant note."""
    body = re.sub(r"^.*?(?:基金项目|基金资助)\s*[:：]\s*|^[*＊]?\s*(?:本文|作者)(?:感谢|受到?|系|是|为|得到)", "", note)
    body = re.sub(r"(?:的?(?:资助|支持|阶段性成果|研究成果|成果))?[。.;；\s]*(?:感谢.*)?$", "", body)
    out: List[Dict[str, str]] = []
    for part in SPLIT.split(body):
        part = part.strip(" 、，,。.")
        if len(part) < 4:
            continue
        m = CODE.search(part)
        name = (part[:m.start()] if m else part).strip(" 、，,")
        name = re.sub(r"^(?:对|由|受|获|得到)", "", name)
        name = re.sub(r"(?<=[\u4e00-\u9fff（(）)])\s+(?=[\u4e00-\u9fff（(）)])", "", name)  # "山 西 省" from the PDF
        name = re.sub(r"[“\"][^”\"]{2,80}(?:[”\"]|$)|《[^》]{2,80}(?:》|$)", "", name).strip(" 、，,")  # the project's title
        if (not name or PROGRAM_ONLY.match(name)) and out:  # "…重点项目(…)和面上项目(…)": the same fund
            base = out[-1].get("funder_zh") or re.sub(r"(?:资助)?(?:重大|重点|面上|青年|一般|专项).*$", "", out[-1]["name"])
            name = base + name
        if not GRANT_WORD.search(name) or len(name) > 60:
            continue
        bare = None if m else re.search(r"([A-Za-z]{0,6}\d[0-9A-Za-z&＆_\-]{5,})\s*(?:部分)?$", name)
        if bare:  # a number printed without brackets: "…应急管理专项项目72271418"
            name = name[:bare.start()].strip(" 、，,")
        codes = [c.strip() for c in re.split(r"[、,，;；]|和|与|及|\s{2,}", m.group(1))] if m else [bare.group(1) if bare else ""]
        for code in codes:
            if code or not m:
                out.append({"name": name, "code": re.sub(r"\s+", "", code), **funder_of(name)})
    return [e for e in out if e["name"]]


# ---- overseas papers: the paragraphs that thank someone ----
COVER = re.compile(r"EconStor|Standard-Nutzungsbedingungen|Terms of use:|Electronic copy available at|"
                   r"This Version is available at|Leibniz-Informationszentrum|Permanent repository link|City Research Online|"
                   r"This is the (?:submitted|accepted) version|White Rose Research Online|eprints\.|Downloaded from", re.I)
KEY = re.compile(r"thank|grateful|acknowledg|support|funded|financed|funding|grant|presented|seminar|conference|"
                 r"workshop|prize|award", re.I)


def snippet(text: str) -> str:
    """What an overseas paper says about its funding and its presentations: the paragraphs of its first
    five pages (after any cover a repository put in front) that thank someone, and its acknowledgements."""
    pages = [p for p in text.split("\f")]
    while len(pages) > 1 and COVER.search(pages[0][:4000]) and not re.search(r"\bAbstract\b|we thank|grateful", pages[0], re.I):
        pages = pages[1:]
    head = "\f".join(pages[:5])
    keep = [p.strip() for p in re.split(r"\n\s*\n", head) if KEY.search(p)]
    rest = "\f".join(pages)
    m = re.search(r"\n\s*(Acknowledg(?:e)?ments?)\s*\n", rest)
    if m and rest[m.start():m.start() + 2500].strip() not in keep:
        keep.append(rest[m.start():m.start() + 2500].strip())
    return "\n\n".join(keep)[:SNIPPET_MAX]


INSTRUCTIONS = """读 papers 里每篇论文的 snippet（论文前几页里致谢、资助的段落），按下面的格式回答，只根据 snippet，不上网、不猜。

每篇一个对象：
{"id": "照抄",
 "funding": [{"name": "资助方，照原文（Swiss National Science Foundation / Duke University / Harvard Business School Division of Research）",
              "program": "项目或资助计划的名称，照原文；没有写 \\"\\"",
              "code": "编号，照原文一个字不改；一个编号一条；没有写 \\"\\"",
              "quote": "包含这条的原句，逐字照抄，最多 400 字"}],
 "talks": [{"event": "会议名或讲座所在的机构，照原文（2025 WFA Annual Meeting / NBER Summer Institute / Harvard Business School）",
            "year": "原文写了年份就写，否则 \\"\\"",
            "kind": "conference（有名字的会议、年会、研讨会、workshop）或 seminar（某大学、机构的讲座）",
            "quote": "逐字照抄的原句"}],
 "awards": [{"name": "奖项或入选名单，照原文", "year": "", "quote": "逐字照抄的原句"}],
 "notes": "读不出或拿不准的情况，一句话；没有写 \\"\\""}

规则：
- 只收论文明确写了的。感谢个人（审稿人、编辑、某位教授的评论）不收。
- 「seminar (and conference) participants at A, B, C」：A、B、C 每个各一条，按它是会议还是机构定 kind。
- 只写「participants at various conferences」这类没有名字的，不收，在 notes 里说一句。
- 大学、研究中心出钱的（financial support from Duke University）也算 funding。
- quote 必须能在 snippet 里逐字找到（换行可以忽略）；一句话里列了多条，每条用同一句。
- 回答写成 {"answers": [按给出的顺序，每篇一个]}，写到 answer_file。"""


def items_by_id(path: Path) -> Dict[str, Dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    return {x["id"]: x for x in (data["items"] if isinstance(data, dict) else data)}


def texts(pattern: str, items: Dict[str, Dict[str, Any]]) -> Dict[str, Path]:
    """Paper id -> its full text, from reading batches' index.json files (the first batch that has it)."""
    out: Dict[str, Path] = {}
    for index in sorted(glob.glob(pattern)):
        folder = Path(index).parent
        for pid, name in json.loads(Path(index).read_text(encoding="utf-8")).items():
            path = folder / "text" / name
            if pid in items and pid not in out and path.exists():
                out[pid] = path
    return out


def load_store() -> Dict[str, Any]:
    return json.loads(STORE.read_text(encoding="utf-8")) if STORE.exists() else {"v": VERSION, "papers": {}}


def save_store(store: Dict[str, Any]) -> None:
    STORE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STORE.with_suffix(".tmp")
    tmp.write_text(json.dumps(store, ensure_ascii=False, indent=1, sort_keys=True), encoding="utf-8")
    os.replace(tmp, STORE)


def grants_entry(note: str, origin: str, by: str) -> Optional[Dict[str, Any]]:
    grants = parse_grants(note)
    if not grants:
        return None
    for g in grants:
        g["quote"] = note
    return {"funding": grants, "talks": [], "awards": [], "from": origin, "by": by}


def crossref_entry(record: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Grants the publisher registered with Crossref ({"funder": [{"name", "award": [...]}]}): one per award number,
    or one per funder without a number. The quote says where it comes from, since there is no sentence to quote."""
    out = []
    for f in record.get("funder") or []:
        name = re.sub(r"\s+", " ", f.get("name") or "").strip()
        if not name or re.search(r"Community Foundation", name, re.I):
            continue  # US community foundations show up where the publisher's lookup matched the wrong funder
        awards = [a.strip() for a in f.get("award") or [] if a and a.strip()] or [""]
        for code in dict.fromkeys(awards):
            out.append({"name": name, "code": code, **funder_of(name),
                        "quote": f"Crossref: {name}" + (f" ({code})" if code else "")})
    return out


def passage(source: str, key: str, quote: str, reach: int = 1500) -> str:
    """The text around `key` in the paper, when it is within `reach` letters of the quoted sentence."""
    flat = re.sub(r"\s+", " ", source)
    letters = [c for c in key if not c.isspace()]
    if not letters:
        return ""
    found = re.search(r"\s*".join(re.escape(c) for c in letters), flat, re.I)
    start = norm(flat).find(norm(quote)[:40])
    if not found or start < 0 or abs(len(norm(flat[:found.start()])) - start) > reach:
        return ""
    a, b = max(0, found.start() - 160), min(len(flat), found.end() + 160)
    return flat[a:b].strip()[:QUOTE_MAX]


def check(answer: Dict[str, Any], source: str) -> tuple:
    """The entries of one answer that the paper's paragraphs bear out, and why the others were refused."""
    text, kept, refused = norm(source), {"funding": [], "talks": [], "awards": []}, []
    for kind in kept:
        for e in answer.get(kind) or []:
            if not isinstance(e, dict):
                continue
            quote = str(e.get("quote") or "")[:QUOTE_MAX]
            key = e.get("code") if kind == "funding" else (e.get("event") if kind == "talks" else e.get("name"))
            why = ""
            if len(norm(quote)) < 8 or norm(quote) not in text:
                why = "the sentence is not in the paper"
            elif kind == "funding" and not norm(e.get("name")) and not norm(e.get("code")):
                why = "no funder"
            elif key and norm(key) not in norm(quote):
                # A long list of meetings is often quoted only in part: take the passage of the paper
                # around the name instead, when it is next to the quoted part (the same paragraph).
                near = passage(source, key, quote)
                if near:
                    quote = near
                else:
                    why = "the name or number is not in the sentence"
            elif kind == "talks" and e.get("kind") not in ("conference", "seminar"):
                why = "kind is neither conference nor seminar"
            if why:
                refused.append({"kind": kind, "entry": e, "why": why})
                continue
            entry = {k: str(e.get(k) or "").strip() for k in ("name", "program", "code", "event", "year", "kind") if e.get(k)}
            entry["quote"] = quote
            if kind == "funding":
                entry.update(funder_of(entry.get("name", "") + " " + entry.get("program", "")))
            if kind == "talks" and entry.get("kind") == "conference":
                entry.update(venue_of(entry["event"]))
            if kind == "awards":
                entry["name"] = str(e.get("name") or "").strip()
            kept[kind].append(entry)
    return kept, refused


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--items", default=str(ROOT / "data" / "journals" / "items.json"))
    ap.add_argument("--pages")
    ap.add_argument("--texts")
    ap.add_argument("--export")
    ap.add_argument("--batch", type=int, default=25)
    ap.add_argument("--import", dest="import_dir")
    ap.add_argument("--by", default="")
    ap.add_argument("--sheet")
    ap.add_argument("--crossref", help="grants registered with Crossref: {id: {doi, funder: [...]}}; only for papers without funding")
    a = ap.parse_args(argv)
    store = load_store()
    papers = store["papers"]
    if a.pages:
        got = 0
        for pid, page in json.loads(Path(a.pages).read_text(encoding="utf-8")).items():
            fund = page.get("fund") or ""
            entry = grants_entry(fund, "page", "rule") if fund else None
            prizes = [x.strip() for x in re.split(r"[；;]", fund) if re.search(r"奖$", x.strip()) and "奖学金" not in x]
            if prizes:  # a journal page now and then lists a prize with the grants: "第三届李占祥管理哲学青年论文奖"
                entry = entry or {"funding": [], "talks": [], "awards": [], "from": "page", "by": "rule"}
                entry["awards"] = [{"name": x, "quote": fund} for x in prizes]
            if entry:
                papers[pid] = {**papers.get(pid, {}), **entry}
                got += 1
        save_store(store)
        print(f"{got} papers with grants from the article pages", file=sys.stderr)
    if a.crossref:
        got = 0
        for pid, record in json.loads(Path(a.crossref).read_text(encoding="utf-8")).items():
            if (papers.get(pid) or {}).get("funding"):
                continue  # what the paper prints wins
            grants = crossref_entry(record)
            if grants:
                old = papers.get(pid) or {"talks": [], "awards": [], "from": "crossref", "by": "crossref"}
                papers[pid] = {**old, "funding": grants, "funding_from": "crossref"}
                got += 1
        save_store(store)
        print(f"{got} papers with grants registered with Crossref", file=sys.stderr)
    if a.texts:
        items = items_by_id(Path(a.items))
        found = texts(a.texts, items)
        zh = {p: t for p, t in found.items() if items[p]["src"] in ZH_SOURCES}
        got = 0
        for pid, path in zh.items():
            if papers.get(pid, {}).get("from") == "page":
                continue
            note = grant_note(path.read_text(encoding="utf-8", errors="ignore"))
            entry = grants_entry(note, "text", "rule") if note else None
            if entry:
                papers[pid] = entry
                got += 1
        save_store(store)
        print(f"{len(zh)} Chinese papers with a text, {got} with grants", file=sys.stderr)
        if a.export:
            out = Path(a.export)
            out.mkdir(parents=True, exist_ok=True)
            todo = [(p, t) for p, t in sorted(found.items()) if p not in zh and p not in papers]
            for n in range(0, len(todo), a.batch):
                chunk = todo[n:n + a.batch]
                label = f"{n // a.batch + 1:03d}"
                (out / f"batch_{label}.json").write_text(json.dumps({
                    "instructions": INSTRUCTIONS, "answer_file": str(out / f"answer_{label}.json"),
                    "papers": [{"id": p, "title": items[p]["title"], "snippet": snippet(t.read_text(encoding="utf-8", errors="ignore"))}
                               for p, t in chunk]}, ensure_ascii=False, indent=1), encoding="utf-8")
            print(f"{len(todo)} overseas papers in {-(-len(todo) // a.batch)} batches", file=sys.stderr)
    if a.import_dir:
        folder = Path(a.import_dir)
        got, refused = 0, {}
        for batch in sorted(folder.glob("batch_*.json")):
            given = {p["id"]: p for p in json.loads(batch.read_text(encoding="utf-8"))["papers"]}
            answer = batch.with_name(batch.name.replace("batch_", "answer_"))
            if not answer.exists():
                continue
            for ans in json.loads(answer.read_text(encoding="utf-8")).get("answers", []):
                if ans.get("id") not in given:
                    continue
                kept, bad = check(ans, given[ans["id"]]["snippet"])
                if bad:
                    refused[ans["id"]] = bad
                papers[ans["id"]] = {**kept, "from": "text", "by": a.by, **({"notes": ans["notes"]} if ans.get("notes") else {})}
                got += 1
        save_store(store)
        (folder / "rejected.json").write_text(json.dumps(refused, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{got} answers kept, {sum(len(v) for v in refused.values())} entries refused", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


# ---- what the site shows ----
MAJOR = {"重大项目", "重大研究计划", "重点项目", "杰出青年科学基金"}


def filter_keys(entry: Dict[str, Any]) -> List[str]:
    """The list page's filters a paper falls under: national grants by level, named conferences."""
    keys = []
    for g in entry.get("funding") or []:
        if g.get("funder") in ("nsfc", "nssfc"):
            keys.append(g["funder"])  # every grant of the fund; its major and key grants once more
            if g.get("level_zh") in MAJOR:
                keys.append(g["funder"] + "-major")
        elif g.get("funder"):
            keys.append(g["funder"])
    keys += [t["venue"] for t in entry.get("talks") or [] if t.get("venue")]
    keys += ["nber" for t in entry.get("talks") or [] if t.get("venue") == "nber-si"]  # the Summer Institute is an NBER meeting too
    if entry.get("awards"):
        keys.append("award")
    return sorted(set(keys))


def page_fields(entry: Dict[str, Any]) -> Dict[str, Any]:
    """What a paper's page shows: grants (name in both languages, number), named conferences (with the
    year), the universities and institutions where it was presented, prizes. Quotes stay in the store."""
    out: Dict[str, Any] = {}
    grants = []
    for g in entry.get("funding") or []:
        zh = (g["funder_zh"] + g.get("level_zh", "")) if g.get("funder_zh") else g.get("name", "")
        en = (g["funder_en"] + (" " + g["level_en"] if g.get("level_en") else "")) if g.get("funder_en") else g.get("name", "")
        if g.get("program") and not g.get("funder_zh"):
            zh = en = (g["name"] + ", " + g["program"]).strip(", ")
        grants.append({"zh": zh, "en": en, **({"c": g["code"]} if g.get("code") else {})})
    if grants:
        out["f"] = grants
    seen, talks, places = set(), [], []
    for t in entry.get("talks") or []:
        if t.get("kind") == "conference":
            year = t.get("year") or (re.search(r"\b(19|20)\d{2}\b", t["event"]) or [""])[0]
            key = (t.get("venue") or norm(t["event"]), year)
            if key in seen:
                continue
            seen.add(key)
            talks.append({"zh": t.get("venue_zh") or t["event"], "en": t.get("venue_en") or t["event"],
                          **({"y": year} if year and t.get("venue") else {})})
        elif t["event"] not in places:
            places.append(t["event"])
    if talks:
        out["c"] = talks
    if places:
        out["s"] = places
    if entry.get("awards"):
        out["w"] = [{"n": a["name"], **({"y": a["year"]} if a.get("year") else {})} for a in entry["awards"]]
    return out


FILTER_NAMES = {
    "nsfc-major": ("国家自然科学基金重大、重点项目", "NSFC major or key grant"),
    "nsfc": ("国家自然科学基金", "National Natural Science Foundation of China"),
    "nssfc-major": ("国家社会科学基金重大、重点项目", "National Social Science Fund major or key grant"),
    "nssfc": ("国家社会科学基金", "National Social Science Fund of China"),
    "award": ("获奖论文", "Award-winning papers"),
}


def filter_names(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The filters in use, with how many papers each has: grants first, then conferences by count."""
    counts: Dict[str, int] = {}
    for it in items:
        for k in it.get("rk", []):
            counts[k] = counts.get(k, 0) + 1
    names = {**{f["id"]: (f["zh"], f["en"]) for f in FUNDERS}, **{v["id"]: (v["zh"], v["en"]) for v in VENUES}, **FILTER_NAMES}
    kinds = {**{f["id"]: "f" for f in FUNDERS}, **{k: "f" for k in FILTER_NAMES if k != "award"}, "award": "w",
             **{v["id"]: "c" for v in VENUES}}
    order = list(FILTER_NAMES)
    return sorted(({"id": k, "zh": names[k][0], "en": names[k][1], "g": kinds[k], "n": n} for k, n in counts.items() if k in names),
                  key=lambda x: ("fcw".index(x["g"]), order.index(x["id"]) if x["id"] in order else 99, -x["n"]))
