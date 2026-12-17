#!/usr/bin/env python3
"""Which series each broker report belongs to, and its date when the file name has none.

    python3 scripts/site/report_series.py [--root 资料/卖方金工研报/券商研报合集]

Reads the title (file name) and the text of the first two pages (pdftotext) of every PDF under
--root and writes data/library/report_series.json: { repository path: {"series": …, "date": …} }.
The report catalog (library.data.js) shows the series next to the broker and groups the broker
collection by broker and series. Run it again when PDFs are added; it needs the files locally
(they live outside Git, see library_index.mjs) and `pdftotext` (poppler).

How a series is found, first match wins, in the title, then in the first page:
  1. "…系列" followed by 之/（/第/a number/：  ("因子选股系列之八十", "Alpha掘金系列之四")
  2. "…之" + a Chinese or Arabic number        ("数量化专题之九十八", "技术指标测试大全之十五")
  3. "…专题 / 评论 / 周报 / 月报" + an issue      ("量化评论（76）", "金工机器学习专题之二")
Broker names, "金融工程", report-type words and quotes around a name are dropped from the series, so
"金融工程专题报告：Alpha掘金系列之二" gives "Alpha掘金系列". No match -> no series.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data" / "library" / "report_series.json"
DEFAULT_ROOT = "资料/卖方金工研报/券商研报合集"

NUM = r"[一二三四五六七八九十百零〇两\d]+"
NAME = r"[一-龥A-Za-z0-9·“”\"「」《》＆&\- ]"
PATTERNS = [
    re.compile(rf"({NAME}{{2,20}}?系列)(?:之|[（(]|第|{NUM}|[：:]|研究|报告|专题)"),
    re.compile(rf"({NAME}{{2,18}}?)之{NUM}"),
    re.compile(rf"({NAME}{{2,16}}?(?:专题|评论|周报|月报|日报|季报))(?:报告)?[（(]?{NUM}"),
]
# Words that are not a series name on their own, or that only label the report.
LABELS = re.compile(r"^(?:\d{6,8}|[一-龥]{2,6}(?:证券|宏源|万国|国际|公司|金工))?[-_ ]*"
                    r"(?:金融工程|金工|量化|专题报告|深度报告|研究报告|专题|报告|深度)?[：:\-—\s]*")
GENERIC = {"研究系列", "专题系列", "报告系列", "深度系列", "量化系列"}
BAD = re.compile(r"^(?:研究|报告|专题|系列|金融工程|金工|量化|深度|策略|市场|投资|本|该|我们)$")
BROKER_WORDS = re.compile(r"(?:国泰君安|申万宏源|申银万国|海通证券|华泰证券|东方证券|广发证券|国信证券|招商证券|中信建投|"
                          r"光大证券|兴业证券|长江证券|方正证券|东吴证券|开源证券|国金证券|天风证券|华安证券|国盛证券|"
                          r"东北证券|浙商证券|财通证券|德邦证券|中信证券|民生证券|银河证券|西南证券|渤海证券|华创证券|"
                          r"东兴证券|中泰证券|安信证券|国联证券|中银国际|华鑫证券|中投证券|联合证券|湘财证券|中金公司|"
                          r"中原证券|爱建证券|财信证券|山西证券|国海证券|太平洋证券)")
DATE = re.compile(r"(20\d\d|19\d\d)\s*[年\-./]\s*(\d{1,2})\s*[月\-./]\s*(\d{1,2})\s*日?")


def clean(series: str) -> str:
    s = BROKER_WORDS.sub("", series)
    s = re.sub(r"^.*[：:]", "", s)  # "金融工程专题报告：Alpha掘金系列" -> "Alpha掘金系列"
    s = LABELS.sub("", s.strip())
    s = s.strip(" -—_·《》\"“”「」").replace("“", "").replace("”", "").replace("「", "").replace("」", "")
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r"^(?:com|cn|DJyanbao)\s*|^[\d\s\-—_.]+", "", s)  # "…DJyanbao.com】华泰…", "2--申万大师…", "43数量化…"
    s = re.sub(r"(申万大师系列).*|^价值投资篇$", "申万大师系列", s)
    return "" if len(s) < 2 or BAD.match(s) or s in GENERIC else s


def series_of(title: str, first_page: str) -> str:
    for text in (title, first_page[:3000]):
        for pattern in PATTERNS:
            for m in pattern.finditer(text):
                s = clean(m.group(1))
                if s:
                    return s
    return ""


def date_of(first_page: str) -> str:
    for m in DATE.finditer(first_page[:4000]):
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 2000 <= y <= 2030 and 1 <= mo <= 12 and 1 <= d <= 31:
            return f"{y:04d}-{mo:02d}-{d:02d}"
    return ""


def first_pages(path: Path) -> str:
    try:
        out = subprocess.run(["pdftotext", "-f", "1", "-l", "2", "-layout", str(path), "-"], capture_output=True, timeout=60)
        return out.stdout.decode("utf-8", "ignore")
    except (subprocess.TimeoutExpired, OSError):
        return ""


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", default=DEFAULT_ROOT)
    args = parser.parse_args(argv)
    files = sorted(p for p in (ROOT / args.root).rglob("*") if p.suffix.lower() == ".pdf")
    if not files:
        raise SystemExit(f"no PDFs under {args.root} (the files live outside Git: fetch them first)")
    with ThreadPoolExecutor(8) as ex:
        texts = list(ex.map(first_pages, files))
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    out = {}
    for path, text in zip(files, texts):
        rel = path.relative_to(ROOT).as_posix()
        entry = {"series": series_of(path.stem, text)}
        if not re.search(r"(?:19|20)\d{6}|(?:19|20)\d\d-\d\d-\d\d", path.stem):
            entry["date"] = date_of(text)
        out[rel] = {k: v for k, v in entry.items() if v}
    # Keep entries of files not present locally (another root, or files not fetched).
    merged = {**{k: v for k, v in old.items() if not k.startswith(args.root.rstrip("/") + "/")}, **out}
    OUT.write_text(json.dumps(dict(sorted(merged.items())), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    named = sum(1 for v in out.values() if v.get("series"))
    dated = sum(1 for v in out.values() if v.get("date"))
    print(f"{len(out)} reports: {named} with a series, {dated} dated from the first page -> {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
