"""The page data for 研报库 → 金融学会议: data/conferences/site.json (the paper list),
data/conferences/dashboard.json (one dashboard per conference marked dashboard: true in sources.yaml)
and data/conferences/sessions.json (every session of every meeting, for the session page).

    python -m scripts.conferences.site_data [--all]

--all also lists papers the model has not described yet (for a local preview only); the dashboard
always counts only described papers for areas, methods and AI, and every paper for schools.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from . import collect, people, titles
from .schools import display_zh, school

SITE_FILE = collect.DATA_DIR / "site.json"
DASHBOARD_FILE = collect.DATA_DIR / "dashboard.json"
SESSIONS_FILE = collect.DATA_DIR / "sessions.json"
TOP_SCHOOLS = 20


KEYWORDS = [
    # Words in a paper's title (English or Chinese) -> a topic counted per meeting, with no model.
    ("ml", "机器学习", "Machine learning", r"machine[- ]learning|deep[- ]learning|neural net|random forest|boost(?:ed|ing)|\bLASSO\b|机器学习|深度学习|神经网络"),
    ("llm", "文本与大模型", "Text and LLMs", r"\btext(?:ual)?\b|language model|\bLLMs?\b|ChatGPT|\bGPT|\bNLP\b|sentiment|文本|大模型|语言模型|情绪"),
    ("ai", "人工智能", "Artificial intelligence", r"artificial intelligence|\bAI\b|generative|algorithm|人工智能|算法|生成式"),
    ("climate", "气候与 ESG", "Climate and ESG", r"climate|carbon|\bESG\b|green|emission|sustainab|environment|气候|碳|绿色|环境|可持续"),
    ("crypto", "加密资产", "Crypto and digital money", r"crypto|bitcoin|blockchain|stablecoin|\bDeFi\b|\btokens?\b|digital currenc|\bCBDC|加密|区块链|数字货币|稳定币|数字人民币"),
    ("fintech", "金融科技与数字化", "Fintech and digitalization", r"fintech|digital|platform|online|金融科技|数字|平台|互联网"),
    ("household", "家庭与散户", "Households and retail investors", r"household|retail investor|individual investor|家庭|散户|个人投资者"),
    ("bank", "银行与信贷", "Banks and credit", r"\bbank|credit|loan|lending|银行|信贷|贷款"),
    ("monetary", "货币政策与通胀", "Monetary policy and inflation", r"monetary|inflation|interest rate|central bank|货币政策|通胀|利率|央行"),
    ("china", "中国", "China", r"\bChina\b|Chinese|中国"),
]
_KW = [(k, re.compile(rx, re.I)) for k, _, _, rx in KEYWORDS]
TOP_AUTHORS = 20
LIST_CAP = 40


def paper_schools(item: Dict[str, Any]) -> List[tuple]:
    """Distinct (school, in China) of a paper's authors, in author order; the presenter's school when a
    program gives the authors' names only (中国金融学年会)."""
    out = []
    orgs = [a.get("org", "") for a in item.get("authors") or []]
    if not any(orgs) and item.get("presenter"):
        orgs = [item["presenter"].get("org", "")]
    for org in orgs:
        name, china = school(org)
        if name and name not in [n for n, _ in out]:
            out.append((name, china))
    return out


def authors_line(item: Dict[str, Any]) -> str:
    names = [a["name"] for a in item.get("authors") or []]
    return ", ".join(names[:4]) + (" 等" if len(names) > 4 else "")


def _authors(item: Dict[str, Any]) -> Dict[str, Any]:
    """The author line `a` and, when it has Chinese names, `ae`: the same names for the English pages
    (as data/journals/site.json has them, so journalPaper.mjs authorLine reads both)."""
    en = people.authors_en([a["name"] for a in item.get("authors") or []][:4])
    return {"a": authors_line(item), **({"ae": en} if en else {})}


def _title(item: Dict[str, Any]) -> Dict[str, Any]:
    """The title `t`, its Chinese `tz` and, for a Chinese title, its English `te`."""
    en = titles.title_en(item)
    return {"t": item["title"], "tz": item.get("title_zh", ""), **({"te": en} if en else {})}


def _session_en(key: str, name: str, item: Dict[str, Any]) -> Dict[str, str]:
    """{key: the session's name in English} for a Chinese one."""
    en = titles.session_en(name, item)
    return {key: en} if en else {}


def _english(value: Any) -> Dict[str, str]:
    """{Chinese name or institution: its English} for the names in lists of [name, institution]."""
    rows = list(value)
    return people.english([r[0] for r in rows], [r[1] for r in rows])


def keywords_of(item: Dict[str, Any]) -> List[str]:
    text = f"{item.get('title', '')} {item.get('title_zh', '')}"
    return [k for k, rx in _KW if rx.search(text)]


_SHARED: set = set()  # links that are a whole program (中国金融学年会's book), not one paper's page


def _brief(it: Dict[str, Any]) -> Dict[str, Any]:
    return {**_title(it), **({} if it["url"] in _SHARED else {"u": it["url"]}),
            **_authors(it), **({"ai": 1} if it.get("ai") else {})}


def build_list(store: Dict[str, Any], confs: List[Dict[str, Any]], everything: bool = False) -> Dict[str, Any]:
    ids = {c["id"] for c in confs}
    shown = [it for it in store["items"] if it["src"] in ids and (it.get("keep") is True or everything)]
    shown.sort(key=lambda it: (it["date"], it["id"]), reverse=True)
    items = [{"d": it["date"], "s": it["src"], "y": it["year"], **_title(it),
              "u": it["url"], **_authors(it), "z": it.get("zh", ""), "e": it.get("en", ""),
              "se": it.get("session", ""), **_session_en("see", it.get("session", ""), it), "si": it.get("session_id", ""), **({"ai": 1} if it.get("ai") else {})} for it in shown]
    sources = []
    for c in confs:
        mine = [it for it in items if it["s"] == c["id"]]
        sources.append({"id": c["id"], "name": c["name"], "name_en": c["name_en"], "group": "conference",
                        "home": c["home"], "count": len(mine), "latest": mine[0]["d"] if mine else "",
                        "years": sorted({it["y"] for it in mine}, reverse=True)})
    return {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "sources": sources, "items": items}


def _by_session(mine: List[Dict[str, Any]]) -> Dict[tuple, List[Dict[str, Any]]]:
    """Papers by session: by session id, as sessions can share a name (中国金融学年会 2022 has six
    「公司金融与治理」 sessions); papers without a session are left out."""
    out: Dict[tuple, List[Dict[str, Any]]] = defaultdict(list)
    for it in mine:
        if it.get("session"):
            out[(it.get("session_id") or it["session"], it["session"])].append(it)
    return out


def _session_names(groups: Dict[tuple, List[Dict[str, Any]]]) -> Dict[tuple, str]:
    """A session's name for the list; a name several sessions share gets the session's number
    ("公司金融与治理（分会场 21）") when the id is one."""
    count = Counter(name for _, name in groups)
    return {(sid, name): f"{name}（分会场 {sid}）" if count[name] > 1 and str(sid).isdigit() else name
            for sid, name in groups}


def _themes(mine: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Sessions grouped into topics: the area most of a session's papers carry, or with no tags yet the
    first title keyword of the session name. Each topic: papers, sessions, three example papers."""
    sessions = _by_session(mine)
    topics: Dict[str, Dict[str, Any]] = {}
    for (_, name), rows in sessions.items():
        area = Counter(d for it in rows for d in (it.get("domains") or [])[:1]).most_common(1)
        key = f"d:{area[0][0]}" if area else next((f"k:{k}" for k in keywords_of({"title": name})), "")
        if not key:
            continue
        t = topics.setdefault(key, {"k": key, "n": 0, "s": 0, "rows": []})
        t["n"] += len(rows)
        t["s"] += 1
        t["rows"] += rows
    out = []
    for t in sorted(topics.values(), key=lambda t: -t["n"])[:12]:
        rows = sorted(t.pop("rows"), key=lambda it: (not it.get("ai"), not it.get("title_zh"), it["title"]))
        out.append({**t, "p": [_brief(it) for it in rows[:3]]})
    return out


def _top_people(counts: Dict[str, Any]) -> List[tuple]:
    total = lambda c: sum(c.values()) if isinstance(c, dict) else c
    return sorted(((n, total(c)) for n, c in counts.items()), key=lambda x: (-x[1], x[0]))[:TOP_AUTHORS]


def _people_en(counts: Dict[str, Any], schools: Dict[str, str]) -> List[List[Any]]:
    """The same ranking for the English pages. Programs print one person in Chinese one year and in Latin
    letters the next (熊熊, Xiong Xiong): in English the two are one row. When several Chinese names are
    spelled alike (刘扬, 刘玚), each keeps its row and the Latin one stays apart."""
    alike: Dict[str, List[str]] = defaultdict(list)
    for n in counts:
        if people.is_chinese(n):
            alike[people.name_en(n)].append(n)
    total: Counter = Counter()
    for n, c in counts.items():
        same = alike.get(n, [])
        total[same[0] if len(same) == 1 else n] += sum(c.values()) if isinstance(c, dict) else c
    rows = sorted(((people.name_en(n) or n, c, n) for n, c in total.items()), key=lambda x: (-x[1], x[0]))[:TOP_AUTHORS]
    return [[en, c, schools.get(n) or schools.get(en, ""), ""] for en, c, n in rows]


def build_dashboard(store: Dict[str, Any], conf: Dict[str, Any], domain_list: List[Dict[str, str]]) -> Dict[str, Any]:
    papers = [it for it in store["items"] if it["src"] == conf["id"]]
    years = sorted({it["year"] for it in papers})
    # The schools worth picking out: Chinese ones at a meeting abroad, the others at one held in China.
    abroad = bool(conf.get("in_china"))
    _SHARED.update(u for u, n in Counter(it["url"] for it in papers).items() if n > 3)
    by_year: Dict[str, Any] = {}
    all_schools: Dict[str, Counter] = defaultdict(Counter)   # school -> year -> papers
    china_names: set = set()
    authors: Dict[str, Counter] = defaultdict(Counter)
    author_school: Dict[str, str] = {}
    discussants: Counter = Counter()
    discussant_school: Dict[str, str] = {}
    seen_disc: set = set()
    kw = {k: [0] * len(years) for k, *_ in KEYWORDS}
    areas = {d["id"]: [0] * len(years) for d in domain_list}
    for yi, y in enumerate(years):
        mine = [it for it in papers if it["year"] == y]
        done = [it for it in mine if it.get("keep")]
        domains = Counter(d for it in done for d in it.get("domains") or [])
        for d, n in domains.items():
            if d in areas:
                areas[d][yi] = n
        methods = Counter(m for it in done for m in it.get("methods") or [])
        schools = Counter()
        side_by: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        china_papers = side_papers = 0
        for it in mine:
            ss = paper_schools(it)
            schools.update(n for n, _ in ss)
            for n, c in ss:
                all_schools[n][y] += 1
                if c:
                    china_names.add(n)
                if c != abroad:
                    side_by[n].append(_brief(it))
            china_papers += any(c for _, c in ss)
            side_papers += any(c != abroad for _, c in ss)
            for k in keywords_of(it):
                kw[k][yi] += 1
            for a in it.get("authors") or []:
                authors[a["name"]][y] += 1
                name, _ = school(a.get("org", ""))
                if name:
                    author_school[a["name"]] = name
            for d in it.get("discussants") or []:
                key = (y, it.get("session_id") if it.get("discussant_level") == "session" else it["id"], d["name"])
                if key in seen_disc or not d.get("name"):
                    continue
                seen_disc.add(key)
                discussants[d["name"]] += 1
                name, _ = school(d.get("org", ""))
                if name:
                    discussant_school[d["name"]] = name
        sessions = _by_session(mine)
        shown_names = _session_names(sessions)
        session_list = []
        for key, rows in sessions.items():
            area = Counter(d for it in rows for d in (it.get("domains") or [])[:1]).most_common(1)
            session_list.append({"n": shown_names[key], **_session_en("ne", shown_names[key], rows[0]), "i": rows[0].get("session_id", ""), "c": len(rows), "d": area[0][0] if area else "",
                                 "ai": sum(1 for it in rows if it.get("ai"))})
        session_list.sort(key=lambda s: (-s["ai"], -s["c"], s["n"]))
        side_groups = sorted(side_by.items(), key=lambda x: (-len(x[1]), x[0]))
        by_year[str(y)] = {
            "papers": len(mine), "described": len(done), "sessions": len(sessions),
            "schools": len(schools), "ai": sum(1 for it in done if it.get("ai")), "chinaPapers": china_papers,
            "sidePapers": side_papers,
            "domains": dict(domains), "methods": dict(methods),
            "top": [[n, display_zh(n), c, n in china_names] for n, c in schools.most_common(TOP_SCHOOLS)],
            "side": [{"s": n, "z": display_zh(n), "n": len(rows), "p": rows[:4]} for n, rows in side_groups[:15]],
            "aiList": [_brief(it) for it in sorted(done, key=lambda it: it["title"]) if it.get("ai")][:LIST_CAP],
            "themes": _themes(mine),
            "sessionList": session_list[:12],
        }
    def series(counter: Counter) -> List[int]:
        return [counter.get(y, 0) for y in years]
    top_all = sorted(all_schools.items(), key=lambda x: (-sum(x[1].values()), x[0]))
    # In English, where the programs print Chinese: the schools the board names, and the two lists of people.
    in_english: Dict[str, Any] = {}
    if any(people.is_chinese(n) for n in [*authors, *discussants]):
        in_english = {"authorsEn": _people_en(authors, author_school), "discussantsEn": _people_en(discussants, discussant_school)}
    placed = [n for n, _ in top_all[:TOP_SCHOOLS]] + [n for n, _ in top_all if (n in china_names) != abroad][:15] \
        + [g["s"] for b in by_year.values() for g in b["side"]] + [r[0] for b in by_year.values() for r in b["top"]] \
        + [r[2] for rows in in_english.values() for r in rows]
    en = people.english([], placed)
    if en:
        in_english["en"] = en
    return {"conf": conf["id"], "name": conf["name"], "name_en": conf["name_en"], "years": years, **in_english,
            "sideKind": "abroad" if abroad else "china",
            "titlesOnly": bool(conf.get("titles_only")), "presenterOrgs": bool(conf.get("presenter_orgs")),
            "keywords": {k: v for k, v in kw.items()}, "areas": {d: v for d, v in areas.items() if any(v)},
            "topAll": [[n, display_zh(n), sum(c.values()), n in china_names, series(c)] for n, c in top_all[:TOP_SCHOOLS]],
            "sideAll": [[n, display_zh(n), sum(c.values()), series(c)] for n, c in top_all if (n in china_names) != abroad][:15],
            "authorsAll": [[n, c, author_school.get(n, ""), display_zh(author_school.get(n, ""))]
                           for n, c in _top_people(authors)],
            "discussantsAll": [[n, c, discussant_school.get(n, ""), display_zh(discussant_school.get(n, ""))]
                               for n, c in _top_people(discussants)],
            "byYear": by_year}


def _session_people(s: Dict[str, Any]) -> List[List[str]]:
    return [*s["ch"], *s["ds"], *(r for p in s["p"] for r in [*p["a"], *p.get("ds", []), *([p["pr"]] if p.get("pr") else [])])]


def _minutes(time: str) -> int:
    """'1:00 PM–3:00 PM' / '8:30–10:00' -> minutes after midnight of the start, for sorting."""
    m = re.match(r"(\d{1,2}):(\d{2})\s*([AP]M)?", time or "", re.I)
    if not m:
        return 24 * 60
    h = int(m.group(1)) % 12 if m.group(3) else int(m.group(1))
    return (h + (12 if (m.group(3) or "").upper() == "PM" else 0)) * 60 + int(m.group(2))


def _people(rows: List[Dict[str, Any]]) -> List[List[str]]:
    return [[p["name"], p.get("org", "")] for p in rows or [] if p and p.get("name")]


def build_sessions(store: Dict[str, Any], confs: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Every session of every meeting: time, chair, and each paper with its authors, presenter,
    discussants and our Chinese lines. Papers the model set aside (keep: false) are left out."""
    meetings: Dict[str, Any] = {}
    for conf in confs:
        papers = [it for it in store["items"] if it["src"] == conf["id"] and it.get("keep") is not False]
        uses = Counter(it["url"] for it in papers)
        shared = {u for u, n in uses.items() if n > 3}
        for y in sorted({it["year"] for it in papers}):
            groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
            for it in papers:
                if it["year"] == y:
                    groups[it.get("session_id") or it.get("session") or "-"].append(it)
            sessions, books = [], set()
            for sid, rows in groups.items():
                first = rows[0]
                # A link only this session's papers share is the session's own page (中国金融学年会
                # 2020–2022: the session's live stream), not the meeting's program book.
                own = first["url"] if len({it["url"] for it in rows}) == 1 and uses[first["url"]] == len(rows) \
                    and "51xueshuo.com" in first["url"] else ""
                books |= {it["url"] for it in rows if it["url"] in shared and it["url"] != own}
                level = first.get("discussant_level")
                area = Counter(d for it in rows for d in (it.get("domains") or [])[:1]).most_common(1)
                sessions.append({
                    "id": sid, "n": first.get("session", ""), **_session_en("ne", first.get("session", ""), first), "d": first["date"], "tm": first.get("time", ""),
                    "ch": _people(first.get("chair")), "ds": _people(first.get("discussants")) if level == "session" else [],
                    "dm": area[0][0] if area else "", **({"su": own} if own else {}),
                    "p": [{**_title(it), **({} if it["url"] in shared or own else {"u": it["url"]}),
                           "a": _people(it.get("authors")), **({"pr": _people([it["presenter"]])[0]} if _people([it.get("presenter")]) else {}),
                           **({"ds": _people(it.get("discussants"))} if level != "session" and it.get("discussants") else {}),
                           "z": it.get("zh", ""), **({"ai": 1} if it.get("ai") else {})} for it in rows],
                })
            sessions.sort(key=lambda s: (s["d"], _minutes(s["tm"]), int(s["id"]) if str(s["id"]).isdigit() else 0, s["n"]))
            en = _english(r for s in sessions for r in _session_people(s))
            meetings[f"{conf['id']}-{y}"] = {"conf": conf["id"], "name": conf["name"], "name_en": conf["name_en"], "year": y,
                                            "shared": sorted(books), "sessions": sessions, **({"en": en} if en else {})}
    return {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "meetings": meetings}


def build_dashboards(store: Dict[str, Any], confs: List[Dict[str, Any]], domain_list: List[Dict[str, str]]) -> Dict[str, Any]:
    boards = [build_dashboard(store, c, domain_list) for c in confs if c.get("dashboard")]
    return {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "domains": [{"id": d["id"], "zh": d["zh"], "en": d.get("label") or d.get("en", d["id"])} for d in domain_list],
            "keywords": [{"id": k, "zh": zh, "en": en} for k, zh, en, _ in KEYWORDS],
            "confs": [b for b in boards if b["years"]]}


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--all", action="store_true")
    args = parser.parse_args(argv)
    from .describe import domains
    confs, store = collect.load_sources(), collect.load_store()
    store = {**store, "items": [people.tidy(it) for it in store["items"]]}
    lacking = people.missing(store["items"])
    if lacking["names"] or lacking["orgs"]:
        print(f"::warning::conferences: names to check {lacking['names'][:30]} (people.yaml), institutions without English {lacking['orgs'][:30]} (journals/orgs_en.yaml)")
    untranslated = titles.missing(it for it in store["items"] if it.get("keep") is not False)
    if untranslated["titles"] or untranslated["sessions"]:
        print(f"::warning::conferences: titles without English {untranslated['titles'][:30]}, sessions without English {untranslated['sessions'][:30]} (conferences/titles_en.json)")
    data = build_list(store, confs, args.all)
    SITE_FILE.parent.mkdir(parents=True, exist_ok=True)
    SITE_FILE.write_text(json.dumps(data, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"site.json: {len(data['items'])} papers")
    sessions = build_sessions(store, confs)
    SESSIONS_FILE.write_text(json.dumps(sessions, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"sessions.json: {sum(len(m['sessions']) for m in sessions['meetings'].values())} sessions in {len(sessions['meetings'])} meetings")
    dash = build_dashboards(store, confs, domains())
    DASHBOARD_FILE.write_text(json.dumps(dash, ensure_ascii=False) + "\n", encoding="utf-8")
    for board in dash["confs"]:
        for y in board["years"]:
            b = board["byYear"][str(y)]
            print(f"- {board['name']} {y}: {b['papers']} papers, {b['sessions']} sessions, {b['schools']} schools, "
                  f"described {b['described']}, AI {b['ai']}, China {b['chinaPapers']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
