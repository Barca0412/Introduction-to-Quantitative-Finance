"""Reviewer's helper: open every news link in a weekly draft and check it against the page.

    python -m scripts.news.check docs/weekly/drafts/2026-W47.md

For each news line (本周要闻 / 产业资讯 / 监管与政策): every link must open (HTTP < 400),
and every number in the line's summary must appear on the first linked page (numbers
written in 亿/万 from billion/million in the source count, as in enrich.py). This checks
the page, not just the feed text the summary was written from. It does not judge wording:
a reviewer still reads each line against the article.
"""

from __future__ import annotations

import re
import sys
from typing import Dict, List

from . import fetchers
from .enrich import numbers, source_number_set

LINK = re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)\)")
NEWS_SECTIONS = ("本周要闻", "产业资讯", "监管与政策")


def news_lines(markdown: str) -> List[str]:
    out, section, pending = [], "", ""
    for line in markdown.splitlines():
        if line.startswith("## "):
            section = line[3:].strip()
            continue
        if section not in NEWS_SECTIONS:
            continue
        if line.startswith("**") and section == "本周要闻":
            pending = line            # the headline; its links are on the 来源 line below
        elif "来源：" in line and pending:
            out.append(pending + " " + line)
            pending = ""
        elif line.startswith("- "):
            out.append(line)
    return out


def summary_of(line: str) -> str:
    text = line.split("来源：", 1)[0]
    text = re.sub(r"^(- |\*\*\d+\. )", "", text)
    return re.sub(r"^「[^」]*」", "", text.strip(" *　")).strip(" *　")


def page_url(url: str) -> str:
    """wallstreetcn.com article pages are rendered by script: read the site's article API."""
    match = re.match(r"https://wallstreetcn\.com/articles/(\d+)", url)
    return f"https://api-one-wscn.awtmt.com/apiv1/content/articles/{match.group(1)}?extract=0" if match else url


def check_line(line: str, pages: Dict[str, str]) -> List[str]:
    problems = []
    links = [url for _, url in LINK.findall(line)]
    if not links:
        return ["no link"]
    for url in links:
        if url not in pages:
            try:
                response = fetchers.get(page_url(url))
                response.encoding = response.encoding if "charset" in response.headers.get("content-type", "") \
                    else response.apparent_encoding
                pages[url] = fetchers.clean_text(response.text, 2_000_000)
            except Exception as exc:
                pages[url] = ""
                problems.append(f"link fails: {url} ({type(exc).__name__}: {str(exc)[:80]})")
    page = pages.get(links[0], "")
    if page:
        found = source_number_set(page)
        missing = [n for n in numbers(summary_of(line)) if n not in found]
        if missing:
            problems.append(f"numbers not on {links[0]}: {', '.join(missing)}")
    return problems


def main(argv: List[str] = None) -> int:
    argv = argv if argv is not None else sys.argv[1:]
    text = open(argv[0], encoding="utf-8").read()
    pages: Dict[str, str] = {}
    bad = 0
    for line in news_lines(text):
        problems = check_line(line, pages)
        bad += bool(problems)
        mark = "OK " if not problems else "!! "
        print(mark + summary_of(line)[:70])
        for p in problems:
            print("     " + p)
    print(f"\n{len(pages)} links opened; {bad} lines need a look")
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
