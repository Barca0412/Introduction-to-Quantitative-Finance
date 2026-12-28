#!/usr/bin/env python3
"""What is on each page people read in the site's PDF reader, so a reading trail can be joined to content.

    python3 reading_content.py index  [--config …] [--limit 20]   # read new files; run from cron
    python3 reading_content.py export [--config …] --out x.csv    # every trail ever recorded, one row per page turn

`index` takes the files that appear in reader events, extracts the text with pdftotext (poppler) and
keeps, per page, the section it belongs to and the figures and tables on it, in
DATA_DIR/page-content.json. Files are read once. The site's own PDFs are read where the server keeps
them (/files/). arXiv papers whose license does not let the site republish them are read from
PRIVATE_PDFS (<arXiv id>.pdf), a folder outside the web root: never serve it. One that is not there yet
is downloaded into it, or to a temporary file when no such folder is set. collect.py adds the
result to the trails it shows; without the file the trails simply have no sections.
Standard library only, like collect.py; PyPDF2 or pypdf is used for PDF bookmarks when installed.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

VERSION = 1
MAX_TRIES = 3
ARXIV_FILE = re.compile(r"^(\d{4}\.\d{4,5})(v\d+)?\.pdf$")
UA = "FinPaperRadar-reader/0.1 (+https://quant.hfthnu.com)"

# ----- sections and captions from a PDF's text

LEADERS = re.compile(r"(\.\s?){4,}|…{2,}")
CAPTION_EN = re.compile(r"^(Figure|Fig\.|Table|Algorithm)\s*([A-Z]?\d{1,3}|[IVX]{1,5})\s*[:.]\s*(\S.*)?$")
CAPTION_ZH = re.compile(r"^(图表|图|表)\s*(\d{1,3})\s*[:：]?\s*(\S.*)$")
CAPTION_ZH_TEXT = re.compile(r"^(展示|给出|显示|描述|列出|是|为|中|所示|和|与|、|，|可以|可见|表明|汇报|报告了)")
NUMBERED = re.compile(r"^(\d{1,2})((?:\.\d{1,2}){0,2})\s*[.、．]?\s*(\S.*)$")
BARE_NUMBER = re.compile(r"^\d{1,2}(\.\d{1,2}){0,2}\.?$")
ROMAN = re.compile(r"^([IVX]{1,5})\.\s+([A-Z].{3,70})$")
CHINESE = re.compile(r"^([一二三四五六七八九十]{1,3})[、.．]\s*(\S.*)$")
NAMED = re.compile(r"^(abstract|introduction|related work|conclusions?|discussion|references|bibliography|acknowledge?ments?|"
                   r"摘要|引言|结论|总结|参考文献|风险提示|附录|投资要点|核心观点)\s*[:：]?$", re.I)
APPENDIX = re.compile(r"^(Appendix(\s+[A-Z])?\b.{0,60}|附录\s*[一二三四A-Z\d]?.{0,30})$")
FRONT = re.compile(r"^(abstract|摘要|投资要点|核心观点)$", re.I)  # says nothing about the pages after it
BARE_LETTER = re.compile(r"^[A-H](\.\d{1,2})?$")
ROMAN_VALUE = {r: i for i, r in enumerate("I II III IV V VI VII VIII IX X XI XII XIII XIV XV".split(), 1)}
CHINESE_VALUE = {c: i for i, c in enumerate("一 二 三 四 五 六 七 八 九 十 十一 十二 十三 十四 十五".split(), 1)}
CJK = re.compile(r"[㐀-鿿]")


def _is_title(text: str) -> bool:
    """Whether the words after a section number read like a title, not a sentence, a list item or data."""
    if LEADERS.search(text) or re.search("请务必|免责", text) or re.search(r"[。；;，,、!=×±%|]$|[=×±→•《]|\.\s+\S", text):
        return False
    if CJK.search(text):
        return 2 <= len(text) <= 36 and not re.match(r"^(年|月|日(?![内频间线])|个|只|倍|元|%|％)", text) and "。" not in text
    words = text.split()
    return bool(re.match(r"^[A-Z]", text)) and 1 <= len(words) <= 12 and len(text) <= 80 \
        and not text.endswith(".") and len(re.findall(r"\d", text)) <= 4


def _lines(page: str, appendix: bool = False) -> List[str]:
    out = [re.sub(r"\s+", " ", x).strip() for x in page.split("\n")]
    out = [x for x in out if x]
    joined: List[str] = []
    skip = False
    for i, x in enumerate(out):
        if skip:
            skip = False
            continue
        # LaTeX headings come out as '3' and 'Method' on two lines
        if (BARE_NUMBER.match(x) or (appendix and BARE_LETTER.match(x))) and i + 1 < len(out) and _is_title(out[i + 1]) \
                and not BARE_NUMBER.match(out[i + 1]) and not BARE_LETTER.match(out[i + 1]):
            joined.append(f"{x.rstrip('.')} {out[i + 1]}")
            skip = True
        else:
            joined.append(x)
    return joined


def _norm(text: str) -> str:
    return re.sub(r"[\s、.．:：,，“”\"'？?]", "", text).lower()


TOC_LINE = re.compile(r"^(.{2,80}?)\s*(?:(?:\.\s?){4,}|…{2,})[\s.…]*(\d{1,3})$")


def contents_marks(pages: List[List[str]]) -> List[Tuple[int, str]]:
    """Sections from the document's own table of contents: [(page, title)]. The printed page number can
    differ from the page in the file, so a title counts only where it is found as a line near there."""
    entries: List[Tuple[str, int]] = []
    last_toc = 0
    for n, lines in enumerate(pages[:8], 1):
        if is_contents(lines):
            last_toc = n
            for x in lines:
                m = TOC_LINE.match(x)
                if m and not CAPTION_ZH.match(x) and not CAPTION_EN.match(x) and not re.match(r"^(图|表|Figure|Table)", x):
                    entries.append((m[1].strip(" .…"), int(m[2])))
    out: List[Tuple[int, str]] = []
    after = last_toc + 1
    for title, printed in entries:
        key = _norm(title)
        found = [n for n in range(after, len(pages) + 1) if len(key) >= 2 and any(_norm(x) == key for x in pages[n - 1])]
        if found:
            page = min(found, key=lambda n: abs(n - printed))
            out.append((page, title))
            after = page
    return out if len(out) >= 3 and len(out) >= len(entries) * 0.5 else []


def is_contents(lines: List[str]) -> bool:
    """A page of contents, or a list of figures."""
    bare = sum(1 for x in lines if re.match(r"^(图表|图|表)\s*\d+$", x))
    return sum(1 for x in lines if LEADERS.search(x)) >= 3 or bare >= 5


def page_content(pages: List[str], bookmarks: Optional[List[Tuple[int, str]]] = None) -> List[Dict[str, Any]]:
    """Per page: s = the section the page starts in, h = sections that begin on it, f = its figures and
    tables. `bookmarks` ([(page, title)]) are used instead of the headings found in the text."""
    texts = [_lines(p) for p in pages]
    seen: Dict[str, int] = defaultdict(int)
    for lines in texts:
        for x in set(lines):
            seen[x] += 1
    running = {x for x, n in seen.items() if n >= 3}  # headers and footers
    bookmarks = bookmarks or contents_marks(texts)
    marks: Dict[int, List[str]] = defaultdict(list)
    for page, title in bookmarks or []:
        marks[page].append(title)
    out: List[Dict[str, Any]] = []
    current = ""
    top = sub = subsub = 0  # the last section number accepted: the next must follow it
    style = ""
    references = False
    for n, text in enumerate(pages, 1):
        lines = _lines(text, True) if references else texts[n - 1]
        row: Dict[str, Any] = {"s": current}
        if is_contents(lines):
            out.append({"s": "目录"})
            continue
        heads: List[str] = list(marks.get(n, []))
        figures: List[str] = []
        for x in lines:
            if x in running:
                continue
            m = CAPTION_EN.match(x)
            if m and len(x) <= 400:
                figures.append(x[:90])
                continue
            m = CAPTION_ZH.match(x)
            if m:
                if not CAPTION_ZH_TEXT.match(m[3]) and len(x) <= 60 and "。" not in x and not LEADERS.search(x):
                    figures.append(x)
                continue
            if bookmarks:
                continue
            if NAMED.match(x) or (APPENDIX.match(x) and _is_title(x)):
                if FRONT.match(x.rstrip(":： ")) and n <= 2:
                    heads, top, sub, subsub, style = [], 0, 0, 0, ""  # numbers above it are authors' affiliations
                heads.append(x.rstrip(":： "))
                references = references or bool(re.match(r"^(references|bibliography|参考文献)", x, re.I))
                continue
            if references and re.match(r"^[A-H](\.\d{1,2})? [A-Z]", x) and _is_title(x):
                heads.append(x)
                continue
            for kind, pattern, value in (("roman", ROMAN, ROMAN_VALUE), ("zh", CHINESE, CHINESE_VALUE)):
                m = pattern.match(x)
                if m and style in ("", kind) and value.get(m[1]) == top + 1 and _is_title(m[2]):
                    top, sub, subsub, style = top + 1, 0, 0, kind
                    heads.append(x)
                    break
            else:
                m = NUMBERED.match(x)
                if not m or style not in ("", "number") or not _is_title(m[3]):
                    continue
                a = int(m[1])
                rest = [int(v) for v in m[2].split(".") if v]
                if not rest and a == top + 1:
                    top, sub, subsub, style = a, 0, 0, "number"
                elif len(rest) == 1 and a == top and rest[0] == sub + 1:
                    sub, subsub = rest[0], 0
                elif len(rest) == 2 and a == top and rest[0] == sub and rest[1] == subsub + 1:
                    subsub = rest[1]
                else:
                    continue
                heads.append(x)
        if heads:
            row["h"] = list(dict.fromkeys(heads))[:8]
            current = "" if FRONT.match(row["h"][-1]) else row["h"][-1]
        if not row["s"] and not row.get("h") and not any("h" in x for x in out):
            row["s"] = "开头"  # cover, summary: before the first section
        if figures:
            row["f"] = list(dict.fromkeys(figures))[:8]
        out.append(row)
    return out


NOT_CONTENT = re.compile(r"^(开头|目录|references|bibliography|参考文献|acknowledge?ments?|免责声明|.{0,4}风险提示)$", re.I)


def section_of_page(row: Dict[str, Any]) -> str:
    """One name for what a page is about: the section it opens in, else the first that begins on it."""
    heads = row.get("h") or []
    return row.get("s") or (heads[0] if heads else "")


# ----- reading a file

def pdf_pages(path: Path, timeout: int = 120) -> List[str]:
    run = subprocess.run(["pdftotext", "-enc", "UTF-8", str(path), "-"], capture_output=True, timeout=timeout)
    if run.returncode != 0:
        raise ValueError("pdftotext: " + run.stderr.decode("utf-8", "replace")[:120])
    pages = run.stdout.decode("utf-8", "replace").split("\f")
    return pages[:-1] if pages and not pages[-1].strip() else pages


def pdf_bookmarks(path: Path) -> List[Tuple[int, str]]:
    """The PDF's own outline, two levels deep: [(page, title)]. Empty without one, or without a library."""
    try:
        try:
            from pypdf import PdfReader
        except ImportError:
            from PyPDF2 import PdfReader
        import logging
        logging.getLogger(PdfReader.__module__.split(".")[0]).setLevel(logging.CRITICAL)
        reader = PdfReader(str(path))
        out: List[Tuple[int, str]] = []

        def walk(items: Iterable[Any], depth: int) -> None:
            for item in items:
                if isinstance(item, list):
                    if depth < 2:
                        walk(item, depth + 1)
                    continue
                page = reader.get_destination_page_number(item)
                title = re.sub(r"\s+", " ", str(item.title or "")).strip()
                # Word templates leave field names behind as bookmarks: REPORTTITLE, _Toc123
                if title and page is not None and page >= 0 and not re.match(r"^(_.*|[A-Z\d_]{6,})$", title):
                    out.append((page + 1, title[:80]))
        walk(reader.outline, 1)
        return out if len(out) >= 3 else []
    except Exception:  # a broken or unusual outline: the text is used
        return []


def read_file(path: Path) -> Dict[str, Any]:
    pages = pdf_pages(path)
    return {"v": VERSION, "pages": page_content(pages, pdf_bookmarks(path))}


# ----- topics: what the site already knows about a paper or report

# A report's subjects, from the words in its file name; without any, the folder it is filed in.
REPORT_TOPICS = [(label, re.compile(words, re.I)) for label, words in (
    ("人工智能选股", r"人工智能|机器学习|深度学习|神经网络|随机森林|GBDT|XGBoost|LSTM|GRU|Transformer|Qlib|强化学习|大模型|GPT|遗传规划"),
    ("因子研究", r"因子|alpha|IC\b"), ("择时", r"择时|RSRS|趋势跟随|拐点"), ("组合优化与风险", r"组合优化|风险模型|风险预算|风险平价|协方差|指数增强"),
    ("行业轮动与配置", r"行业轮动|行业配置|资产配置|风格轮动|FOF"), ("高频与微观结构", r"高频|微观结构|分钟|逐笔|订单|日内"),
    ("期货与衍生品", r"期货|CTA|期权|基差|商品"), ("基金研究", r"基金"), ("事件与情绪", r"事件|情绪|舆情|文本|分析师|北向"),
    ("基本面量化", r"基本面|财务|业绩|盈利|估值"))]


def report_topics(name: str, folder: str) -> List[str]:
    return [label for label, words in REPORT_TOPICS if words.search(name)][:4] or [folder]


def paper_topics(data_dir: Path, ids: Iterable[str]) -> Dict[str, List[str]]:
    """{arXiv id: Chinese topic labels} from the site's own paper data."""
    want = set(ids)
    if not want or not data_dir.is_dir():
        return {}
    labels: Dict[str, str] = {}
    try:
        for group in json.loads((data_dir / "taxonomy.json").read_text("utf-8")).values():
            for item in group if isinstance(group, list) else []:
                if isinstance(item, dict) and item.get("id") and item.get("zh"):
                    labels.setdefault(item["id"], item["zh"])
    except (OSError, ValueError):
        pass
    out: Dict[str, List[str]] = {}
    for file in sorted(data_dir.glob("**/papers-*.json")):
        try:
            data = json.loads(file.read_text("utf-8"))
        except (OSError, ValueError):
            continue
        for p in data if isinstance(data, list) else data.get("papers") or data.get("items") or []:
            if p.get("id") in want:
                tags = [*(p.get("fd") or []), *(p.get("tt") or []), *(p.get("m") or [])]
                out[p["id"]] = list(dict.fromkeys(labels.get(t, t) for t in tags))[:8]
    return out


# ----- commands

def _load(path: Path) -> Dict[str, Any]:
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return {}


def _save(path: Path, data: Dict[str, Any]) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), "utf-8")
    os.chmod(tmp, 0o600)
    tmp.replace(path)


def local_files(root: Path) -> Dict[str, Path]:
    """{file name as the reader sends it (120 characters at most): path} of the PDFs the site serves."""
    out: Dict[str, Path] = {}
    for base, dirs, names in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d != "journals")
        for name in names:
            if name.lower().endswith(".pdf"):
                out.setdefault(name[:120], Path(base) / name)
    return out


def download(arxiv_id: str, to: Path) -> None:
    request = urllib.request.Request(f"https://arxiv.org/pdf/{arxiv_id}", headers={"User-Agent": UA})
    until = time.monotonic() + 300  # arXiv is slow from the server
    with urllib.request.urlopen(request, timeout=60) as response, to.open("wb") as f:
        while chunk := response.read(65536):
            f.write(chunk)
            if f.tell() > 60_000_000 or time.monotonic() > until:
                raise ValueError("too large or too slow")


def index(names: Iterable[str], store: Path, files_root: Path, data_dir: Path, limit: int = 20,
          private: Optional[Path] = None) -> int:
    content = _load(store)
    names = list(dict.fromkeys(names))
    todo = [n for n in names if content.get(n, {}).get("v") != VERSION and content.get(n, {}).get("tries", 0) < MAX_TRIES]
    local = local_files(files_root) if todo else {}
    done = 0
    for name in todo[:limit]:
        m = ARXIV_FILE.match(name)
        try:
            path = local.get(f"{m[1]}.pdf" if m else name)
            if not path and m and private and (private / f"{m[1]}.pdf").is_file():
                path = private / f"{m[1]}.pdf"
            if path:
                entry = read_file(path)
                if not m:
                    entry["topics"] = report_topics(name, path.parent.name)
            elif m:
                with tempfile.TemporaryDirectory() as tmp:
                    pdf = Path(tmp) / "paper.pdf"
                    download(name[:-4], pdf)
                    entry = read_file(pdf)
                    if private and private.is_dir():
                        shutil.copyfile(pdf, private / f"{m[1]}.part")
                        (private / f"{m[1]}.part").replace(private / f"{m[1]}.pdf")
                time.sleep(3)  # arXiv asks for one request every three seconds
            else:
                raise ValueError("not among the site's files")
            content[name] = entry
            done += 1
        except Exception as error:  # noqa: BLE001 - one bad file must not stop the rest
            content[name] = {"tries": content.get(name, {}).get("tries", 0) + 1, "error": str(error)[:160]}
            print(f"{name}: {error}", file=sys.stderr)
        _save(store, content)
    missing = {ARXIV_FILE.match(n)[1]: n for n in names if ARXIV_FILE.match(n) and "topics" not in content.get(n, {})}
    for paper, topics in paper_topics(data_dir, missing).items():
        content.setdefault(missing[paper], {})["topics"] = topics
    _save(store, content)
    print(f"{done} read, {max(0, len(todo) - limit)} left for the next run, {len(content)} known")
    return done


def export(trails: List[Dict[str, Any]], content: Dict[str, Any], out) -> int:
    """One row per page turn: who, when, which file, its topics, the page, the seconds, what is on it."""
    w = csv.writer(out)
    w.writerow(["读者编号", "地区", "设备", "打开时间(UTC)", "文件", "标题", "主题", "全文页数", "第几步", "页码", "停留秒数", "是否往回翻", "所在章节", "本页新章节", "本页图表", "说明"])
    n = 0
    for r in trails:
        for v in r["views"]:
            entry = content.get(v["file"], {})
            pages = entry.get("pages") or []
            head = [r["id"], r["place"], r["device"], v["t"], v["file"], v["title"], "、".join(entry.get("topics") or []), v["pages"] or ""]
            if not v["trail"]:
                w.writerow([*head, "", "", v["at_least"] or "", "", "", "", "", f"没有逐页记录；读到 {v['pct']}%，停留是下限"])
                n += 1
            for i, (page, secs) in enumerate(v["trail"]):
                row = pages[page - 1] if 0 < page <= len(pages) else {}
                w.writerow([*head, i + 1, page, secs, "是" if i and page < v["trail"][i - 1][0] else "", section_of_page(row),
                            "；".join(row.get("h") or []), "；".join(row.get("f") or []), ""])
                n += 1
    return n


def main() -> int:
    import collect
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("command", choices=["index", "export"])
    p.add_argument("--config", default=None)
    p.add_argument("--limit", type=int, default=20)
    p.add_argument("--out")
    a = p.parse_args()
    cfg = collect.load_config(a.config or str(collect.HERE / "config.env"))
    store = Path(cfg["DATA_DIR"]).expanduser() / "page-content.json"
    trails = collect.all_trails(cfg)
    if a.command == "index":
        if not shutil.which("pdftotext"):
            print("pdftotext (poppler-utils) is not installed", file=sys.stderr)
            return 1
        site = Path(cfg.get("WEBROOT") or "/var/www/quant")
        private = Path(cfg["PRIVATE_PDFS"]).expanduser() if cfg.get("PRIVATE_PDFS") else None
        if private and private.resolve().is_relative_to(site.resolve()):
            print("PRIVATE_PDFS is inside the web root: these papers must not be served", file=sys.stderr)
            return 1
        index([v["file"] for r in trails for v in r["views"]], store, site / "files", site / "arxiv-data", a.limit, private)
        return 0
    if not a.out:
        p.error("export needs --out")
    with open(a.out, "w", newline="", encoding="utf-8-sig") as f:  # the mark lets Excel read the Chinese
        os.chmod(a.out, 0o600)
        print(f"{export(trails, _load(store), f)} rows -> {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
