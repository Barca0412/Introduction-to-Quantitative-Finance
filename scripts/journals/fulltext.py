"""Which data a paper uses, read from its full text: sample, period, variables, sources.

    python -m scripts.journals.fulltext --fetch DIR [--ids FILE] [--only jryj] [--limit 30]
    python -m scripts.journals.fulltext --export DIR [--batch 3] [--tag r2]
    python -m scripts.journals.fulltext --import DIR [--by NAME]
    python -m scripts.journals.fulltext --sheet FILE.csv [--ids FILE]
    python -m scripts.journals.fulltext --front DIR

An abstract rarely says which years a sample covers, which databases it comes from or how the
variables are measured; the paper's research design does. So for journals whose site gives the full
text to everyone (金融研究 for now):
  --fetch   download each paper's PDF into DIR/pdf and turn it into text (pdftotext) in DIR/text;
            nothing is fetched twice;
  --export  write, for each paper, the part of its text from the research design to the conclusion
            (DIR/paper_NNNN.txt) and DIR/batch_NNN.json (instructions + which papers) for another
            model to answer, e.g. agents in a Claude Code session; answers go to DIR/answer_NNN.json
            as {"answers": [{"id": …, "title": …, …}]}. A paper whose answer was rejected is
            exported again with the reason; --tag keeps a second round's files apart;
  --import  check every answer against the paper's text (validate) and keep the good ones in
            items.json as item["data_full"]; what was rejected and why goes to DIR/rejected.json.
--sheet writes a table to check by hand.
--front DIR fills what a journal's article page does not give but its paper prints (中国工业经济):
each author's institution, from the note at the foot of the first page, and the English abstract at
the end of the paper. Only papers that have none yet; what is already there is never replaced.

DIR is a working folder outside the repository and outside anything a web server serves. The PDFs
and their text stay there (a paper is downloaded once: the journal's site limits how many full
texts one address may fetch a day); they are never committed, uploaded to a release or shown on
the site. Only the short fields of item["data_full"] leave DIR.

What validate() enforces: the answer repeats the paper's title; every number written in Chinese
(sample, period, filters, measures) is a number in the paper, and so is every number of three digits
or more written in English; every source's name is written in the paper; every variable and control has
its name or its symbol written in the paper (a name the paper does not use is marked as the
model's); the quoted sentence is kept only when it is in the paper (letters and digits compared, so
line breaks and footnote marks do not matter). How a variable is measured is the model's own wording and cannot be checked word for
word: the page each name first appears on is looked up in the text and stored, to check by hand.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from decimal import Decimal
import subprocess
import sys
import time
import unicodedata
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from . import collect, tag

VERSION = 2             # of what item["data_full"] holds; papers read under an older one are read again
BODY_MAX = 40000        # characters of a paper given to the model; longer ones are cut at the end
HEAD = 1500             # of the first page, where the abstract names the sample
LATE = 0.4              # a "design" heading beyond this share of the paper is a later section (an in-sample test, say): the data came before it
INTRO_MAX = 2500        # and of the introduction's sentences about the data
TEXT_MAX = 1500         # no field is cut short on purpose; this only stops a runaway answer
LIST_MAX = 60           # likewise for the number of variables, controls, sources, filters
NAME_MAX = 60
QUOTE_MAX, QUOTE_MIN = 160, 12
PAGE_MARK = "[PDF 第 {n} 页]"
ROLES = {"dependent": "被解释变量", "explanatory": "核心解释变量", "mechanism": "机制变量", "moderator": "调节变量",
         "instrument": "工具变量", "other": "其他关键变量"}

# A section heading of a Chinese paper: "三、研究设计", "（一）样本与数据", "3.1 数据来源".
HEADING = re.compile(r"^\s*(?:[（(]?[一二三四五六七八九十]+[）)、．.]|\d+\.\d+(?:\.\d+)*\s)\s*(\S.{0,24})$", re.M)
TOP_HEADING = re.compile(r"^\s*[一二三四五六七八九十]+、\s*(\S.{0,24})$", re.M)
# Headings that open the research design, best first.
# A section heading of an English paper that opens its data or design: "3. Data", "III. Data and Sample", "4.1 Empirical design".
HEADING_EN = re.compile(r"^\s*(?:[IVX]+\.?|\d+(?:\.\d+)*\.?)\s+[^\n]{0,40}\b(?:data|sample|empirical (?:design|strategy|method)|research design|methodology)\b[^\n]{0,40}$", re.M | re.I)
HEADING_WORDS = [re.compile(p) for p in (r"数据|样本", r"研究设计|实证设计|实证策略|识别策略", r"模型设定|模型构建|变量")]
ENDING = re.compile(r"^\s*[一二三四五六七八九十]+、\s*[^\n]{0,10}(?:结论|结语|总结|启示)[^\n]{0,12}$|^\s*参\s*考\s*文\s*献\s*$", re.M)
# Sentences that say where the data come from or which years they cover.
MENTIONS = re.compile(r"数据来源|数据来自|数据取自|来源于|样本期|样本区间|样本选择|研究样本|为样本|作为样本|数据库")


def needs(item: Dict[str, Any]) -> bool:
    return (item.get("data_full") or {}).get("v") != VERSION


def pdf_url(item: Dict[str, Any], journal: Dict[str, Any]) -> str:
    """Where the journal's site serves the paper's PDF to everyone, or '' when we know no such address."""
    if re.match(r"https?://", item.get("pdf") or ""):
        return item["pdf"]  # the address the article page itself gives (世界经济, 中国工业经济)
    if journal.get("kind") == "magtech":
        m = re.match(r"(https?://[^/]+/)CN/abstract/abstract(\d+)\.shtml", item.get("url", ""))
        if m:
            return f"{m.group(1)}CN/article/downloadArticleFile.do?attachType=PDF&id={m.group(2)}"
    return ""


# 金融研究 sets some punctuation in a font of its own; pdftotext gives private-use characters for it. Without this a
# share of 24.06% reads "2406%" and "*ST" reads "ST".
GLYPHS = str.maketrans({"\ue010": ".", "\ue011": "-", "\ue012": "*", "\ue10b": "'"})


def clean(text: str) -> str:
    """Full-width digits and letters as plain ones ("２０１５" -> "2015"), and the journal's own punctuation glyphs."""
    return unicodedata.normalize("NFKC", text.translate(GLYPHS))


LIGATURES = [(r"(?<=[a-z-])¤ ?(?=[a-z])", "ff"), (r"(?<=[a-z-])¢ ?(?=[a-z])", "ffi"),
             (r"(?<=[a-z])(?:…|\.\.\.)(?=[a-z])", "fi"), (r"(?<![a-z])‡(?=[a-z])", "fl"),
             ("\x1b", "ff"), ("\x1c", "fi"), ("\x1d", "fl"), ("\x1e", "ffi"), ("\x1f", "ffl")]  # TeX's own font positions


def ligatures(text: str) -> str:
    """The joined letters some English papers' fonts turn into signs: "tender-o¤er", "coe¢ cient", "signi…cant"."""
    for sign, letters in LIGATURES:
        text = re.sub(sign, letters, text)
    return text


def pdf_pages(path: Path) -> List[str]:
    """The PDF's text, one string per page (pdftotext, in reading order)."""
    out = subprocess.run(["pdftotext", "-enc", "UTF-8", str(path), "-"], capture_output=True, timeout=120, check=True)
    return [clean(page) for page in out.stdout.decode("utf-8", "ignore").split("\f")]


def tidy(page: str) -> str:
    """Repairs what the typesetting does to the text: a watermark printed one character to a line
    in the middle of sentences (金 / 融 / 研 / 究), and numbers and Latin words broken into one or
    two characters a line ("2\\n01\\n5—2021" for 2015—2021, "CS\\nMAR" for CSMAR)."""
    lines = [line for line in page.split("\n") if not re.fullmatch(r"\s*[一-鿿]\s*", line)]
    return re.sub(r"(?<=[0-9A-Za-z_.,%*-])\n(?=[0-9A-Za-z_.,%)*-])", "", "\n".join(lines))


def spaced_numbers(page: str) -> str:
    """管理科学学报 sets a gap after the decimal point ("0. 05") and between groups of three digits ("2 250",
    "0. 018 5"), and some of its spaces come out as U+FFFD: numbers are written the plain way, so that an answer
    can be checked against them. Only digits on one line are joined."""
    page = page.replace("\ufffd", " ")
    page = re.sub(r"(?<![\d.])(\d{1,3}(?: \d{3})*)\. ?(\d+)", r"\1.\2", page)
    page = re.sub(r"(?<![\d.])(\d+\.\d{3}) (\d{1,3})(?![\d.])", r"\1\2", page)
    return collect.joined_thousands(page)


# What a journal's own typesetting needs beyond clean() and tidy(), applied when its text is saved.
TEXT_FIXES: Dict[str, Callable[[str], str]] = {"jmsc": spaced_numbers}


def read_pages(path: Path) -> List[str]:
    pages = [clean(page) for page in path.read_text(encoding="utf-8").split("\f")]
    text = "".join(pages)
    if len(re.findall(r"[一-鿿]", text)) < 0.01 * len(text):  # an English paper: its lines end between words, tidy() would join them
        return pages
    return [tidy(page) for page in pages]


def _marked(pages: List[str]) -> str:
    return "".join(f"\n{PAGE_MARK.format(n=n)}\n{page}" for n, page in enumerate(pages, 1))


def _design_start(text: str) -> Optional[int]:
    """Where the section that holds the research design begins in the marked text, if it can be told."""
    for words in HEADING_WORDS:
        hit = next((m for m in HEADING.finditer(text) if words.search(m.group(1)) and m.start() > 600), None)
        if hit:  # from the numbered section this heading is in: the model often comes before the data
            part = re.match(r"\s*(\d+)\.\d", hit.group(0))
            if part:  # "2.3 数据说明" belongs to "2 研究设计": from there, or from 2.1 when that line is not found
                first = re.search(rf"^[ \t]*{part.group(1)}\. ?1[ \t]+(?![节式表图])[^\n,.，。;；]{{1,30}}$", text[600:hit.end()], re.M)
                start = 600 + first.start() if first else hit.start()
                names = [m.start() for m in re.finditer(rf"^[ \t]*{part.group(1)}[ \t]+[\u4e00-\u9fff][^\n,.，。;；]{{0,30}}$", text[:start], re.M)]
                return names[-1] if names and names[-1] > 600 and start - names[-1] < 2500 else start
            tops = [m.start() for m in TOP_HEADING.finditer(text) if 600 < m.start() <= hit.start()]
            return tops[-1] if tops and hit.start() - tops[-1] < 6000 else hit.start()
    return None


def design_page(pages: List[str]) -> int:
    """The page the research design begins on (1 when it cannot be told)."""
    text = _marked(pages)
    english = next((m.start() for m in HEADING_EN.finditer(text) if m.start() > 4000), None)  # past the first page
    start = _design_start(text) or english
    return max(text.count(PAGE_MARK.split("{")[0], 0, start), 1) if start else 1


def design_text(pages: List[str]) -> str:
    """What the model reads, with page marks: the top of the first page (the abstract), what the
    introduction says about the data, then the paper from the section that holds its research design to its conclusion. Variables used for
    mechanisms and further analysis are defined after the design, so nothing in between is left
    out. Without a recognisable design heading, or with one that comes late, the whole paper up to its conclusion."""
    text = _marked(pages)
    mark = PAGE_MARK.split("{")[0]
    start = _design_start(text)
    head = text[:HEAD].strip()
    stop = next((m.start() for m in ENDING.finditer(text) if m.start() > 3000), len(text))
    late = start is not None and (start > LATE * len(text) or start > 0.3 * len(text) and stop <= BODY_MAX)
    if start is None or start < HEAD or late:
        start, head = 0, ""
    else:  # what the introduction says about the data (the period is sometimes only stated there)
        said, last = [], HEAD
        for m in MENTIONS.finditer(text, HEAD, start):
            if m.start() >= last and sum(map(len, said)) < INTRO_MAX:
                last = min(m.end() + 250, start)
                said.append(text[max(HEAD, m.start() - 250):last].strip())
        head = "\n\n[…]\n\n".join([head] + said)
    end = next((m.start() for m in ENDING.finditer(text) if m.start() > start + 3000), len(text))
    body = text[start:min(end, start + BODY_MAX)].strip()
    if not body.startswith(mark):
        body = f"{PAGE_MARK.format(n=max(text.count(mark, 0, start), 1))}\n{body}"
    return f"{head}\n\n[…]\n\n{body}" if head else body


def instructions() -> str:
    roles = ", ".join(f'"{key}" ({name})' for key, name in ROLES.items())
    return f"""Each paper comes as a text file (in Chinese): the top of its first page, then the paper from its research design
to just before its conclusion. Write down, completely, which data the paper uses and how it measures things, the way a
finance or economics scholar wants to know before deciding to read or replicate it. Completeness matters more than
brevity: there is no length limit, and nothing the paper states may be left out. For every paper return one JSON object:
{{
  "id": "the paper's id, copied",
  "title": "the paper's title, copied exactly",
  "sample_zh": "the sample, in Chinese, in full: who or what is observed (which firms, funds, banks, households, cities, bonds), the unit of observation and frequency (公司—年度, 债券—半年度, 城市对—年份, 季度时间序列), the number of observations and of firms/cities/… as stated, and treatment and control groups when there are any",
  "sample_en": "the same in English",
  "period_zh": "the period the sample covers, as the paper writes it (\\"2015 年 1 月—2024 年 12 月\\"); \\"\\" when it is not stated",
  "period_en": "the same in English (\\"January 2015 – December 2024\\")",
  "filters_zh": ["every step the paper takes to select and clean the sample, one per entry, in Chinese (剔除金融业公司; 剔除 ST、PT 公司; 连续变量上下各 1% 缩尾)"],
  "filters_en": ["the same steps in English, in the same order"],
  "variables": [
    {{"role": "one of {roles}",
      "name_zh": "the variable's name exactly as the paper writes it (经营风险)",
      "name_en": "its name in English (Operating risk)",
      "symbol": "its symbol in the paper (Risk1), or \\"\\"",
      "measure_zh": "how it is measured or constructed, in Chinese, in full: the formula in words, the window, the unit, the transformation (取对数, 除以总资产), and which data it is built from; \\"\\" only when the paper does not say",
      "measure_en": "the same in English"}}
  ],
  "controls": [{{"name_zh": "a control variable's name exactly as the paper writes it", "name_en": "its name in English", "symbol": "its symbol, or \\"\\""}}],
  "sources": [
    {{"name": "a database, survey, yearbook, website or other source, copied exactly as the paper writes it (CSMAR, Wind, 中国家庭金融调查, 《中国城市统计年鉴》)",
      "provides_zh": "which data or variables the paper takes from it, in Chinese (债券利率、机构投资者持股数据)",
      "provides_en": "the same in English"}}
  ],
  "quote": "one sentence copied from the paper, character for character, that states the period or the sample (at most 120 characters); \\"\\" when there is none"
}}

Rules:
- List EVERY key variable: every dependent variable, every core explanatory variable, every mechanism, moderating and
  instrumental variable, and every other variable the analysis turns on (grouping variables of the heterogeneity analysis,
  alternative measures used in robustness checks). Read to the end: mechanism and further-analysis variables are defined
  in the later sections. Variables with several versions (Risk1, Risk2) are separate entries.
- One entry per variable or control: never join several in one entry (four policy dummies are four entries; "子代的性别"
  and "子代的健康状况" are two controls).
- List EVERY control variable the paper names, names only. Fixed effects are not variables: leave them out.
- List EVERY source the paper names as where data come from, and say for each what it provides. Leave out other papers it cites.
- Use only this paper's text. Never add a year, a count, a variable, a definition or a database from what such papers usually do.
- Copy numbers as written, in digits; do not turn a number written in words into digits (每百人 stays 每百人, not 每 100 人). Copy names (variables, controls, sources) as the paper writes them: they are checked
  against the paper's text by a program, and a number or source that is not there, or a variable with neither its name nor
  its symbol there, gets the whole answer rejected. When the paper gives a variable or control only a symbol and a
  definition, give the symbol and name it by what the definition measures (Lev defined as 总负债/总资产: 资产负债率), never
  by a fragment of the definition.
- Write what the paper states. Do not write what it does not state ("文中未给出企业总数", "不设处理组") and do not comment.
- A symbol that the text extraction has visibly broken (stray line breaks, lost subscripts) may be repaired; when unsure, "".
- The quote must be copied, not rewritten or shortened in the middle; a sentence broken across lines is one sentence. Do not
  copy the page marks ("{PAGE_MARK.format(n=3)}").
- The text comes from a PDF: it contains running heads, footnotes, table fragments and formulas in pieces. Read past them.
  A variable-definition table (变量定义) is usually the most complete list of variables and controls: use it.
- A paper without regressions (time-series or calibrated macro model): the series it uses are variables with role "other",
  and "controls" is []. A paper without any data (pure theory, a review): "" for every text and [] for every list."""


# Added to instructions() for a paper written in English.
ENGLISH = """

This paper is written in English. Where the text above speaks of a Chinese paper, this holds instead:
- The text file is the whole paper with its appendices, page by page, taken from a PDF. Definitions of variables often stand
  in an appendix after the references: read to the last page.
- name_en of every variable and control is copied as the paper writes it (it is checked against the text); name_zh is your
  Chinese translation. A source's name is copied as the paper writes it (CRSP, Compustat, Morningstar Direct).
- Every *_zh field is your Chinese rendering of what the paper states: natural, precise Chinese as a finance scholar writes
  it, with the established Chinese terms. Every *_en field stays in the paper's own words or close to them.
- Numbers stay in the paper's digits (1999, 12,345, 1%). A number the paper writes in words ("five", "two-thirds") is written
  in words in Chinese too (五、三分之二), never as digits. An amount in million or billion may be written in 万 or 亿
  ($2.5 billion: 25 亿美元).
- A measure says how the variable is computed: numerator, denominator, window, unit, transformation, data. "本国减美国" or
  "取自某文献" alone is not a measure: say what is subtracted or taken, or leave it "" when the paper does not say.
- The quote is one English sentence copied character for character, at most 250 characters."""


def _letters(text: str) -> str:
    return re.sub(r"[^0-9a-z一-鿿]", "", clean(text or "").casefold())


def _bigrams(text: str) -> set:
    letters = _letters(text)
    return {letters[i:i + 2] for i in range(len(letters) - 1)}


def _numbers(text: str) -> List[str]:
    """The whole numbers a text writes. A comma is part of a number only as a thousands mark ("13,591");
    between numbers it is punctuation ("降至 1.23,2012 年前" has 23 and 2012, "n=-3,-2,0,1" four numbers)."""
    return [n.replace(",", "") for n in re.findall(r"\d{1,3}(?:,\d{3})+(?!\d)|\d+", clean(text or ""))]


def _in_english(figure: str, unit: str) -> set:
    """The digits English writes for an amount the paper gives in 万 or 亿: "5万" is 50,000, "19.68万" 196,800,
    "3693亿" 369.3 billion, "500万" 5 million. Only forms of one or more are read (not "0.05 million")."""
    value = Decimal(figure) * (10 ** 4 if unit == "万" else 10 ** 8)
    found = set()
    for scale in (1, 10 ** 3, 10 ** 6, 10 ** 9, 10 ** 12):
        if value >= scale:
            found |= set(re.findall(r"\d+", format(value / scale, "f").rstrip("0") if value % scale else str(value // scale)))
    return found


def _run_together(text: str) -> set:
    """The numbers of table cells that the PDF text prints with nothing between them. Only what is certainly
    run together is taken apart: a number with two decimal points ("0.01910.4678" is 0.0191 and 0.4678,
    "-8017.113244.645" is 8017.113 and 244.645), a fraction too long to be one ("0.2545933" is 0.254 and 5933),
    a count before a decimal ("69200.7873" is 6920 and 0.7873), counts in a row ("7436117937280442"), and
    spaced thousands after another cell ("19 47915 893")."""
    found = set()
    for run in re.findall(r"\d+(?:\.\d+)+", text):
        whole, *fractions = run.split(".")
        if len(whole) >= 3:
            found.add(whole[:-1])       # the count, without the next cell's digit before its point
        for n, part in enumerate(fractions):
            if n < len(fractions) - 1 or len(part) >= 5:
                for decimals in (2, 3, 4):
                    if decimals < len(part):
                        found |= {part[:decimals], part[decimals:], part[decimals:-1]}
    for run in re.findall(r"\d{8,}", text):
        found |= {run[i:i + size] for size in (3, 4, 5, 6) for i in range(len(run) - size + 1)}
    # A count with a space, with a cell right before or after it ("19 47915 893", "1077 52534 430" ends in 34 430):
    # its head may be the tail of the cell before, so each reading of the head is taken.
    for head, tail in re.findall(r"(?=(\d{1,3}) (\d{3})(?:\D|$|\d\.\d|\d{1,3} \d{3}))", text):
        found |= {head + tail, head, tail}
    return found - {""}


MONTHS = "January February March April May June July August September October November December".split()


def _in_chinese(figure: str, unit: str) -> set:
    """The digits Chinese writes for an amount an English paper gives in thousands, millions, billions or trillions:
    "$2.5 billion" is 25 亿, "1.2 million" 120 万, "3 trillion" 3 万亿 or 30000 亿."""
    value = Decimal(figure) * {"th": 10 ** 3, "mi": 10 ** 6, "mn": 10 ** 6, "bi": 10 ** 9, "bn": 10 ** 9,
                               "tr": 10 ** 12, "tn": 10 ** 12}[unit.lower()[:2]]
    found = set()
    for scale in (10 ** 4, 10 ** 8, 10 ** 12):
        if value >= scale / 100:
            found |= set(re.findall(r"\d+", format((value / scale).normalize(), "f")))
    return found


class _Paper:
    """The paper's text in the forms the checks compare against. An English paper (english=True) is compared word by
    word where a Chinese one is compared by pairs of characters: nearly every pair of letters is in any English text."""

    def __init__(self, pages: List[str], english: bool = False):
        pages = [ligatures(p) for p in pages] if english else pages
        self.pages, self.english = pages, english
        self.page_letters = [_letters(p) for p in pages]
        self.letters = "".join(self.page_letters)
        self.pairs = _bigrams("".join(pages))
        self.first = design_page(pages)
        # Whole numbers as the paper writes them: "5" is not in a paper for having "2015" in it. Read three ways,
        # since a count can be written "13,591", and a table or a line break can put spaces inside or between numbers.
        text = clean("".join(pages))
        # An English paper's counts can come out with spaces at the comma: "1, 380, 334" in a formula, "58 ,335".
        comma = r"(?<=\d) ?,\s?(?=\d{3}(?!\d))" if english else r"(?<=\d)[,，](?=\d{3}(?!\d))"
        joined = re.sub(comma, "", text)
        self.numbers = set(re.findall(r"\d+", text)) | set(re.findall(r"\d+", joined)) | set(re.findall(r"\d+", re.sub(r"\s+", "", joined)))
        if english:  # "≥ 20,000" with a footnote's number set against it comes out as "20,00036".
            self.numbers |= {n.replace(",", "") for n in re.findall(r"(?<![\d.,])\d{1,3}(?:,\d{3})+(?=\d{1,2}(?!\d))", text)}
        # A journal that writes thousands with a space ("388 729"): the number, and its groups. In a table the PDF text
        # can run it into the next cell ("219 8260.8016" is 219 826 and 0.8016), so a decimal may follow directly.
        for spaced in re.findall(r"(?<![\d.])\d{1,3}(?: \d{3})+(?=\D|$|\d\.\d)", text):
            self.numbers |= {spaced.replace(" ", ""), *spaced.split(" ")}
        self.numbers |= _run_together(text)
        # "每百人" may be written "per 100 people" in English.
        self.numbers |= {n for word, n in (("每百", "100"), ("每千", "1000"), ("每万", "10000")) if word in text}
        # "5万名投资者" is "50,000 investors" in English: the same amount in the other language's units.
        for figure, unit in re.findall(r"(\d+(?:\.\d+)?)\s*(万|亿)", joined):
            self.numbers |= _in_english(figure, unit)
        if english:
            self.words = {w[:6] for w in re.findall(r"[a-z]{3,}", re.sub(r"-\s*\n\s*", "", text).casefold())}
            self.numbers |= {str(n) for n, month in enumerate(MONTHS, 1) if month in text or month[:3] in text}
            for figure, unit in re.findall(r"(\d+(?:\.\d+)?)[\s-]*(thousand|million|billion|trillion|(?:mn|bn|tn|mil|bil|mio)\b)", joined, re.I):
                self.numbers |= _in_chinese(figure, unit)

    def share(self, text: str) -> float:
        """How many of an English text's words the paper has (their first six letters: "clustered" for "clustering")."""
        words = re.findall(r"[a-z]{3,}", clean(text).casefold())
        return sum(w[:6] in self.words for w in words) / len(words) if words else 0.0

    def has(self, name: str) -> bool:
        wanted = _letters(name)
        if self.english and wanted.isalpha() and len(wanted) < 5:  # "age" is not in a paper for having "average" in it
            spelled = r"[^0-9a-z]{0,2}".join(wanted)  # "I/B/E/S", "R&D"
            return any(re.search(rf"(?<![a-z]){spelled}(?![a-z])", clean(p).casefold()) for p in self.pages)
        return bool(wanted) and (wanted in self.letters or self.english and self._over_page_end(wanted))

    def _over_page_end(self, wanted: str) -> bool:
        """A name cut by the end of a page, where a footnote stands between its two parts."""
        return any(after.startswith(wanted[cut:]) and wanted[:cut] in before
                   for cut in range(4, len(wanted) - 4)
                   for before, after in zip(self.page_letters, self.page_letters[1:]))

    def near(self, name: str) -> bool:
        """A name the paper does not write as such but whose wording is the paper's: at least three quarters of
        its pairs of characters are in the paper ("被并购企业技术水平" for 被并购企业的技术水平). A variable
        the paper does not have ("股价崩盘风险" in a paper on green bonds) fails this."""
        if self.english:
            return self.share(name) >= 0.9
        pairs = _bigrams(name)
        return len(pairs) >= 3 and sum(pair in self.pairs for pair in pairs) >= 0.75 * len(pairs)

    def page(self, name: str, part: int = 0) -> Optional[int]:
        """The page a name is first written on, from the research design on (before it, a name is only announced)."""
        wanted = _letters(name)[:part or None]
        found = [n for n, p in enumerate(self.page_letters, 1) if wanted and wanted in p]
        return next((n for n in found if n >= self.first), found[0] if found else None)


def _pair(raw: Dict[str, Any], key: str, where: str, paper: _Paper, required: bool = False, both: bool = True) -> Tuple[str, str]:
    zh, en = tag._text(raw, f"{key}_zh"), tag._text(raw, f"{key}_en")
    if bool(zh) != bool(en) and both:
        raise tag.TagError(f"{where}{key}_zh and {key}_en: give both or neither")
    if required and not zh:
        raise tag.TagError(f"{where}{key}_zh is empty")
    if len(zh) > TEXT_MAX or len(en) > TEXT_MAX * 3:
        raise tag.TagError(f"{where}{key} is too long")
    missing = [n for n in _numbers(zh) if n not in paper.numbers] + [n for n in _numbers(en) if len(n) >= 3 and n not in paper.numbers]
    if missing:
        raise tag.TagError(f"{where}{key}: numbers not written in the paper: {', '.join(dict.fromkeys(missing))}")
    return zh, en


def _list(raw: Dict[str, Any], key: str) -> List[Any]:
    value = raw.get(key) or []
    if not isinstance(value, list) or len(value) > LIST_MAX:
        raise tag.TagError(f"{key} must be a list of at most {LIST_MAX}")
    return value


def _named(entry: Any, where: str, paper: _Paper) -> Dict[str, Any]:
    """A variable or control. Its Chinese name, its symbol, or at least the name's wording must be in the paper:
    a paper often gives only a symbol and a definition, and the name is then the model's ("named": "model").
    A symbol not in the paper is dropped."""
    if not isinstance(entry, dict):
        raise tag.TagError(f"{where} must be objects")
    zh, en = tag._text(entry, "name_zh"), tag._text(entry, "name_en")
    if not zh or not en or len(zh) > NAME_MAX or len(en) > NAME_MAX * 3:
        raise tag.TagError(f"{where}: every entry needs name_zh and name_en")
    symbol = tag._text(entry, "symbol")
    symbol = symbol if symbol and len(symbol) <= NAME_MAX and len(_letters(symbol)) >= 2 and paper.has(symbol) else ""
    written = en if paper.english else zh  # the name as the paper writes it; the other one is a translation
    if not paper.has(written) and not symbol and not paper.near(written):
        raise tag.TagError(f"{where}: neither the name nor a symbol is written in the paper: {written}")
    out: Dict[str, Any] = {"name_zh": zh, "name_en": en}
    if symbol:
        out["symbol"] = symbol
    if not paper.has(written):
        out["named"] = "model"
    page = paper.page(written) or paper.page(symbol)
    if page:
        out["page"] = page
    return out


def validate(raw: Any, item: Dict[str, Any], pages: List[str]) -> Dict[str, Any]:
    """What to store as item["data_full"] (without "v", "from", "by"), or tag.TagError."""
    if not isinstance(raw, dict):
        raise tag.TagError("the answer is not a JSON object")
    if not tag.same_title(raw.get("title"), item["title"]):
        raise tag.TagError("title does not match the paper with this id")
    paper = _Paper(pages, tag.language(item) == "en")
    out: Dict[str, Any] = {}
    for key in ("sample", "period"):
        zh, en = _pair(raw, key, "", paper)
        if zh:
            out[f"{key}_zh"], out[f"{key}_en"] = zh, en
    steps_zh, steps_en = _list(raw, "filters_zh"), _list(raw, "filters_en")
    if len(steps_zh) != len(steps_en):
        raise tag.TagError("filters_zh and filters_en: the same steps in both")
    steps = [_pair({"s_zh": zh, "s_en": en}, "s", "filters: ", paper, required=True) for zh, en in zip(steps_zh, steps_en)]
    if steps:
        out["filters_zh"], out["filters_en"] = [s[0] for s in steps], [s[1] for s in steps]
    variables = []
    for entry in _list(raw, "variables"):
        var = _named(entry, "variables", paper)
        role = str(entry.get("role") or "").strip().lower()
        if role not in ROLES:
            raise tag.TagError(f"variables: role must be one of {', '.join(ROLES)} (got {role or 'nothing'})")
        zh, en = _pair(entry, "measure", f"variables ({var['name_zh']}): ", paper, both=False)
        variables.append({"role": role, **var, **({"measure_zh": zh} if zh else {}), **({"measure_en": en} if en else {})})
    if variables:
        out["variables"] = variables
    controls = [_named(entry, "controls", paper) for entry in _list(raw, "controls")]
    if controls:
        out["controls"] = controls
    sources = []
    for entry in _list(raw, "sources"):
        if not isinstance(entry, dict):
            raise tag.TagError("sources must be objects")
        name = tag._text(entry, "name")
        if not name or len(name) > NAME_MAX * (3 if paper.english else 1):
            raise tag.TagError("sources: every entry needs a name (a short one)")
        parts = [part for part in re.split(r"[（()）]", name) if len(_letters(part)) >= 2]  # "万得数据库(Wind)": either form
        if not paper.has(name) and not any(paper.has(part) for part in parts):
            raise tag.TagError(f"sources: name not written in the paper: {name}")
        zh, en = _pair(entry, "provides", f"sources ({name}): ", paper, both=False)
        page = paper.page(name) or next((paper.page(part) for part in parts if paper.has(part)), None)
        sources.append({"name": name, **({"provides_zh": zh} if zh else {}), **({"provides_en": en} if en else {}), **({"page": page} if page else {})})
    if sources:
        out["sources"] = sources
    quote = str(raw.get("quote") or "").strip()
    if quote.casefold() in tag.EMPTY_WORDS:
        quote = ""
    wanted = _letters(quote)
    # Every number and name is checked on its own, so a quote that is not word for word is left out, not a reason to reject.
    if quote and len(quote) <= QUOTE_MAX * (2 if paper.english else 1) and len(wanted) >= QUOTE_MIN and wanted in paper.letters:
        out["quote"] = quote
        page = paper.page(quote) or paper.page(quote, QUOTE_MIN)  # over a page break: where it starts
        if page:
            out["page"] = page
    if out and "sample_zh" not in out:
        raise tag.TagError("variables or sources without a sample")
    return out


# What follows an institution in an author note of the older kind: "厦门大学经济学院教授，博士生导师，管理学博士".
_RANK = re.compile(r"(?:副|助理|特聘|讲席)?(?:教授|研究员)$|讲师$|博士后$|(?:硕博连读|博士|硕士)?研究生$|博士生$|硕士生$")
_ORG_END = re.compile(r"大学|学院|学部|研究院|研究所|研究中心|中心|实验室|委员会|银行|公司|局|部|院|所|站|系")
_CJK_GAP = re.compile(r"(?<=[\u4e00-\u9fff，；。、：,;:（）()])\s+(?=[\u4e00-\u9fff，；。、：,;:（）()])")


def note_orgs(page: str, authors: List[str]) -> List[str]:
    """Each author's first institution from the note at the foot of a paper's first page, in the
    authors' order; [] unless the note names every author. Two ways the note is printed:
    "作者董鸿儒,中央财经大学创新发展学院;顾博航,中央财经大学…。通讯作者:…" and
    "[作者简介] 魏志华，厦门大学经济学院教授，博士生导师，管理学博士；吴德千，…。通讯作者：…".
    Only the institution is kept: ranks, degrees and e-mail addresses are not."""
    text = _CJK_GAP.sub("", unicodedata.normalize("NFKC", page).replace("\n", " "))
    text = re.sub(r"\s+", " ", text)
    if not authors:
        return []
    starts = [m.start() for m in re.finditer(re.escape(authors[0]) + r"\s*,", text)]
    for start in reversed(starts):  # the note is the last place the first author's name is followed by a comma
        note = re.split(r"通讯作者|电子邮箱|电子信箱|本文为|感谢", text[start:])[0]
        found: Dict[str, str] = {}
        for part in re.split(r"[;。]", note):
            name, comma, rest = part.strip().partition(",")
            name = name.replace(" ", "")
            org = rest.split(",")[0].split("、")[0].strip()
            rank = _RANK.search(org)
            if rank:  # cut back to where the institution's own name ends
                ends = [e.end() for e in _ORG_END.finditer(org[:rank.start()])]
                end = ends[-1] if ends else 0
                org = org[:end + 1] if org[end:end + 1] == ")" else org[:end]  # "管理学院(创业学院)讲师"
            if comma and name in authors and name not in found and _ORG_END.search(org):
                found[name] = org.replace("(", "（").replace(")", "）")
        if len(found) == len(set(authors)):
            return [found[a] for a in authors]
    return []


def english_abstract(pages: List[str]) -> str:
    """The English abstract printed at the end of a paper, from "Abstract:" to "Keywords:", as one
    paragraph; "" when the paper prints none or it does not read as English."""
    text = "\n".join(pages[-3:])
    m = None
    for m in re.finditer(r"Abstract\s*[:：]\s*(.+?)\s*Key\s*[Ww]ords\s*[:：]", text, re.S):
        pass  # the last one: the paper's own, not one it quotes
    if not m:
        return ""
    body = m.group(1)
    body = re.sub(r"(?<=[a-z])-\n(?=[a-z])", "-", body)  # a compound broken at its hyphen stays a compound
    body = re.sub(r"\s+", " ", body).strip()
    body = re.sub(r"(?<=\d), (?=\d{3}\b)", ",", body)  # "200, 000" as the typesetting spaces it
    cjk = len(re.findall(r"[\u4e00-\u9fff]", body))
    return body if len(body) >= 300 and cjk == 0 else ""


def fill_front(items: List[Dict[str, Any]], texts: Dict[str, List[str]]) -> Dict[str, int]:
    """item["orgs"] and item["abstract_en"] from the paper itself, for the papers in texts that have
    none yet. Nothing that is already there is replaced."""
    got = {"papers": 0, "orgs": 0, "abstract_en": 0}
    for it in items:
        pages = texts.get(it["id"])
        if not pages:
            continue
        got["papers"] += 1
        if not any(it.get("orgs") or []):
            orgs = note_orgs(pages[0], it.get("authors") or [])
            if orgs:
                it["orgs"] = orgs
                got["orgs"] += 1
        if not (it.get("abstract_en") or "").strip():
            abstract = english_abstract(pages)
            if abstract:
                it["abstract_en"] = abstract
                got["abstract_en"] += 1
    return got


def fetch(items: List[Dict[str, Any]], journals: Dict[str, Dict[str, Any]], directory: Path,
          http: Callable = collect._get, wait: Callable = time.sleep, to_pages: Callable = pdf_pages) -> Dict[str, int]:
    """DIR/pdf/<n>.pdf and DIR/text/<n>.txt for every paper whose journal serves its PDF;
    DIR/index.json maps id -> the text file."""
    (directory / "pdf").mkdir(parents=True, exist_ok=True)
    (directory / "text").mkdir(parents=True, exist_ok=True)
    index_file = directory / "index.json"
    index: Dict[str, str] = json.loads(index_file.read_text(encoding="utf-8")) if index_file.exists() else {}
    got = {"fetched": 0, "had": 0, "no_address": 0, "failed": 0}
    for it in items:
        if it["id"] in index:
            got["had"] += 1
            continue
        url = pdf_url(it, journals.get(it["src"], {}))
        if not url:
            got["no_address"] += 1
            continue
        name = f"{len(index) + 1:04d}"
        pdf = directory / "pdf" / f"{name}.pdf"
        wait(collect.DELAY * 3)
        try:
            body = http(url, collect.API_UA).content
            if not body.startswith(b"%PDF"):
                raise ValueError("not a PDF")
            pdf.write_bytes(body)
            pages = [TEXT_FIXES.get(it["src"], str)(page) for page in to_pages(pdf)]
            if sum(len(p) for p in pages) < 2000:
                raise ValueError("no text in the PDF (scanned?)")
        except Exception as exc:  # one paper failing does not stop the rest
            got["failed"] += 1
            print(f"- failed: {it['title'][:40]}: {exc}", flush=True)
            pdf.unlink(missing_ok=True)  # nothing usable: the next run tries again
            continue
        (directory / "text" / f"{name}.txt").write_text("\f".join(pages), encoding="utf-8")
        index[it["id"]] = f"{name}.txt"
        index_file.write_text(json.dumps(index, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        got["fetched"] += 1
    return got


def load_texts(directory: Path) -> Dict[str, List[str]]:
    index_file = directory / "index.json"
    index = json.loads(index_file.read_text(encoding="utf-8")) if index_file.exists() else {}
    return {pid: read_pages(directory / "text" / name) for pid, name in index.items() if (directory / "text" / name).exists()}


def load_raw_texts(directory: Path) -> Dict[str, List[str]]:
    """The pages as pdftotext gave them, line breaks kept (note_orgs and english_abstract read lines)."""
    index_file = directory / "index.json"
    index = json.loads(index_file.read_text(encoding="utf-8")) if index_file.exists() else {}
    return {pid: (directory / "text" / name).read_text(encoding="utf-8").split("\f")
            for pid, name in index.items() if (directory / "text" / name).exists()}


def _rejected(directory: Path) -> Dict[str, str]:
    path = directory / "rejected.json"
    listed = json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
    return {r["id"]: r["why"] for r in listed if r.get("id")}


def export_batches(items: List[Dict[str, Any]], texts: Dict[str, List[str]], directory: Path, size: int = 3, label: str = "") -> int:
    """DIR/paper_<n>.txt (what to read) and DIR/batch_<label>NNN.json (instructions and which papers)."""
    index = json.loads((directory / "index.json").read_text(encoding="utf-8"))
    before = _rejected(directory)
    label = f"{label}_" if label else ""
    n = 0
    for start in range(0, len(items), size):
        n += 1
        papers = []
        for it in items[start:start + size]:
            english = tag.language(it) == "en"
            name = f"{'full' if english else 'paper'}_{Path(index[it['id']]).stem}.txt"
            (directory / name).write_text((_marked(texts[it["id"]]).strip() if english else design_text(texts[it["id"]])) + "\n", encoding="utf-8")
            paper = {"id": it["id"], "title": it["title"], "text_file": str(directory / name)}
            if it["id"] in before:
                paper["rejected_before"] = f"Your earlier answer for this paper was rejected: {before[it['id']]}. Answer again in full, with this fixed."
            papers.append(paper)
        (directory / f"batch_{label}{n:03d}.json").write_text(json.dumps(
            {"instructions": instructions() + (ENGLISH if any(tag.language(it) == "en" for it in items[start:start + size]) else ""), "answer_file": str(directory / f"answer_{label}{n:03d}.json"),
             "answer_format": '{"answers": [one object per paper, in the order given]}', "papers": papers},
            ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return n


STUDY_KEYS = ("question_zh", "theories", "hypotheses", "methods", "unusable")  # an answer to study.py's question, not to this one


def import_answers(store: Dict[str, Any], texts: Dict[str, List[str]], directory: Path, by: str) -> Dict[str, int]:
    """Answer files are read in name order, so a later round's answer replaces an earlier one's. study.py keeps its
    answer files in the same folder: they are left alone, or each would be stored as a paper without data and
    would hide the rejection of that paper's real answer."""
    by_id = {it["id"]: it for it in store["items"]}
    got, rejected, kept = {"kept": 0, "rejected": 0, "unknown": 0}, {}, set()
    for path in sorted(directory.glob("answer_*.json")):
        try:
            answers = json.loads(path.read_text(encoding="utf-8")).get("answers") or []
        except (ValueError, AttributeError):
            rejected[path.name] = {"file": path.name, "why": "not a JSON object with answers"}
            continue
        for raw in answers:
            if isinstance(raw, dict) and any(key in raw for key in STUDY_KEYS):
                continue
            item = by_id.get(str((raw or {}).get("id", ""))) if isinstance(raw, dict) else None
            if item is None or item["id"] not in texts:
                got["unknown"] += 1
                continue
            try:
                data = validate(raw, item, texts[item["id"]])
            except tag.TagError as exc:
                if item["id"] not in kept:
                    rejected[item["id"]] = {"file": path.name, "id": item["id"], "title": item["title"], "why": str(exc), "answer": raw}
                continue
            item["data_full"] = {"v": VERSION, **data, "from": "open-pdf" if tag.language(item) == "en" else "journal-pdf", "by": by}
            kept.add(item["id"])
            rejected.pop(item["id"], None)
    got["kept"], got["rejected"] = len(kept), len(rejected)
    (directory / "rejected.json").write_text(json.dumps(list(rejected.values()), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return got


SHEET_HEAD = ["序号", "期刊", "标题", "原文链接", "样本", "时间段", "样本筛选", "被解释变量", "核心解释变量", "机制、调节、工具及其他关键变量",
              "控制变量", "数据来源（各提供什么）", "原文依据（论文里的原句）", "PDF 页码", "摘要版的数据说明（对照）", "哪里不对", "应该改成什么"]


def variable_line(var: Dict[str, Any], role: bool = False) -> str:
    """"经营风险（Risk1）：……〔第 7 页〕", for the sheet."""
    line = var["name_zh"] + (f"（{var['symbol']}）" if var.get("symbol") else "")
    if role:
        line = f"[{ROLES[var['role']]}] {line}"
    if var.get("measure_zh"):
        line += f"：{var['measure_zh']}"
    return line + (f"〔第 {var['page']} 页〕" if var.get("page") else "")


def sheet_rows(items: List[Dict[str, Any]], names: Dict[str, str]) -> List[List[str]]:
    rows = []
    for n, it in enumerate(items, 1):
        full = it.get("data_full") or {}
        if full.get("v") != VERSION:
            full = {}
        variables = full.get("variables", [])
        of = lambda *roles: "\n".join(variable_line(v, len(roles) > 1) for v in variables if v["role"] in roles)
        rows.append([
            str(n), names.get(it["src"], it["src"]), it["title"], it["url"], full.get("sample_zh", ""), full.get("period_zh", ""),
            "\n".join(full.get("filters_zh", [])), of("dependent"), of("explanatory"), of("mechanism", "moderator", "instrument", "other"),
            "、".join(c["name_zh"] + (f"（{c['symbol']}）" if c.get("symbol") else "") for c in full.get("controls", [])),
            "\n".join(s["name"] + (f"：{s['provides_zh']}" if s.get("provides_zh") else "") + (f"〔第 {s['page']} 页〕" if s.get("page") else "")
                      for s in full.get("sources", [])),
            full.get("quote", ""), str(full.get("page", "")), (it.get("tags") or {}).get("data_zh", ""), "", ""])
    return rows


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--fetch", metavar="DIR")
    parser.add_argument("--export", metavar="DIR")
    parser.add_argument("--import", dest="import_dir", metavar="DIR")
    parser.add_argument("--sheet", metavar="FILE")
    parser.add_argument("--front", metavar="DIR")
    parser.add_argument("--only", default="", help="journal ids, comma separated")
    parser.add_argument("--ids", metavar="FILE", help="a JSON list of paper ids: only these papers")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--batch", type=int, default=3)
    parser.add_argument("--tag", default="", help="a label for this round's batch and answer files (r2)")
    parser.add_argument("--by", default="claude-haiku (agent)")
    args = parser.parse_args(argv)
    journals = {j["id"]: j for j in collect.load_sources()}
    names = {j["id"]: j["name"] for j in journals.values()}
    store = collect.load_store()
    chosen = [it for it in store["items"] if it.get("keep") is True]
    if args.only:
        chosen = [it for it in chosen if it["src"] in set(args.only.split(","))]
    if args.ids:
        order = {pid: n for n, pid in enumerate(json.loads(Path(args.ids).read_text(encoding="utf-8")))}
        chosen = sorted((it for it in chosen if it["id"] in order), key=lambda it: order[it["id"]])
    if args.fetch:
        todo = [it for it in chosen if needs(it)]
        got = fetch(todo[:args.limit] if args.limit else todo, journals, Path(args.fetch))
        print(f"fetched {got['fetched']}, already there {got['had']}, no address {got['no_address']}, failed {got['failed']}")
    elif args.export:
        texts = load_texts(Path(args.export))
        todo = [it for it in chosen if needs(it) and it["id"] in texts]
        print(f"{len(todo)} papers in {export_batches(todo, texts, Path(args.export), args.batch, args.tag)} batches -> {args.export}")
    elif args.import_dir:
        got = import_answers(store, load_texts(Path(args.import_dir)), Path(args.import_dir), args.by)
        collect.save_store(store)
        print(f"kept {got['kept']}, rejected {got['rejected']}, unknown ids {got['unknown']}")
    elif args.front:
        got = fill_front(chosen, load_raw_texts(Path(args.front)))
        collect.save_store(store)
        print(f"{got['papers']} papers read: institutions for {got['orgs']}, an English abstract for {got['abstract_en']}")
    elif args.sheet:
        done = chosen if args.ids else [it for it in chosen if not needs(it)]  # a given list: every paper, kept or not
        path = Path(args.sheet)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("w", encoding="utf-8-sig", newline="") as f:
            writer = csv.writer(f)
            writer.writerow(SHEET_HEAD)
            writer.writerows(sheet_rows(done, names))
        print(f"{len(done)} papers -> {args.sheet}")
    else:
        parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
