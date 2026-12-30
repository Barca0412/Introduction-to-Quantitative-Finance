"""What an arXiv paper of the radar does, read from its full text, and checked against it.

    python -m scripts.arxiv_radar.study --export DIR --meta FILE [--ids FILE] [--tag a1]
    python -m scripts.arxiv_radar.study --import DIR --meta FILE [--by NAME]
    python -m scripts.arxiv_radar.study --sheet DIR --out FILE.csv

The radar's enrichment reads the abstract. A reader deciding whether to build on a paper, and step two
of this work (which data AI x finance papers are made with), need what is in the body: the task, every
data set with its market, frequency, period, size and split, the model part by part with its equations,
the baselines, the metrics, the main numbers, the ablations, the code, and for a paper that backtests a
trading strategy how the backtest is set up. fulltext.py downloads and parses the papers into DIR; then

  --export  writes DIR/batch_<tag>NNN.json, one paper each (three to a batch once mixed up the numbers of
            two papers in the journals' version of this), with the instructions for that paper's type and
            the path of its text, for another model to answer, e.g. agents in a Claude Code session. The
            answer goes to DIR/answer_<tag>NNN.json as {"answers": [{...}]}. A paper whose answer was
            rejected is exported again with the reason and its previous answer.
  --import  checks every answer against the paper (validate) and keeps the good ones in DIR/study.json
            (an entry corrected by hand carries "edited" and is left alone until a newer answer comes);
            what was rejected and why goes to DIR/rejected.json.
  --sheet   writes a CSV for checking by hand (WPS or Excel open it).

--meta is a JSON file {id: {title, paper_type, ...}} of the radar's records for these papers.

What validate() enforces:
  - the answer repeats the paper's title;
  - every number of two or more characters in a text (outside equations) is a number of the paper;
  - the names of data sets, baselines, metrics, base models and evaluation sets are written in the paper;
  - each data set's "written" sentence, each backtest note marked stated, and each quote is the paper's
    own sentence: 80 % of its runs of six letters are in the paper;
  - a main result's two numbers are in the table it names (HTML papers) or in the paper (PDF papers);
  - an equation in a part is one the paper prints: for an HTML paper its LaTeX matches one of the paper's
    equations or formulas after spacing and bracing are evened out; a PDF paper's equations are only
    checked to typeset and are marked as read from the PDF;
  - a paper said to backtest answers every backtest question, a paper said not to answers none.
What it cannot check: how a module, an objective or a finding is described is the model's own wording.
"""

from __future__ import annotations

import argparse
import csv
import difflib
import json
import re
from decimal import Decimal
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from . import fulltext

VERSION = 2
# A paper type whose answer changed shape later: its entries kept under an older version are asked again.
TYPE_VERSION = {"benchmark": 3}   # 3: every model's score ("scores") instead of ours against the strongest baseline


def version(paper_type: str) -> int:
    return TYPE_VERSION.get(paper_type, VERSION)
NAME_MAX = 120
TEXT_MAX = 2500
RICH_MAX = 6000
COPIED = 0.8
RUN = 6
EQUATION_MATCH = 0.9

KINDS = {"price": "行情（价格、成交量）", "orderbook": "订单簿与逐笔成交", "fundamentals": "财务报表与公司基本面",
         "filings": "公告、财报与监管文件文本", "news": "新闻文本", "social": "社交媒体与论坛文本",
         "transcripts": "业绩电话会与访谈文本", "macro": "宏观与利率数据", "alternative": "另类数据（卫星、网络搜索、ESG 等）",
         "transactions": "交易流水、贷款与客户数据", "qa": "问答与考试题目", "synthetic": "模拟或生成的数据", "other": "其他"}
FREQUENCIES = ["tick", "second", "minute", "hourly", "daily", "weekly", "monthly", "quarterly", "annual", "static", "mixed", ""]
USES = ["train", "validation", "test", "features", "evaluation", "other"]
ORIGINS = {"existing": "现成数据库或公开数据集", "collected": "作者自己采集", "constructed": "作者在现成数据上加工、标注而成",
           "synthetic": "模拟生成"}
ADAPTATIONS = ["prompting", "fine-tuning", "prompting+fine-tuning", "pretraining", "rl", "other"]
BACKTEST = {"period": "回测期起止", "time_split": "训练和测试是否按时间先后切开", "costs": "交易成本",
            "slippage": "滑点", "rebalance": "调仓频率", "survivorship": "退市股与幸存者偏差",
            "constraints": "涨跌停、卖空等交易限制", "benchmark": "比较基准（指数或策略）"}
# Which parts a paper of each type describes (paper_type from the radar's taxonomy).
PARTS = {
    "method": {"module": "模型的组成部分", "objective": "训练目标与损失函数"},
    "system": {"architecture": "系统架构", "deployment": "部署场景", "evaluation": "评测方式"},
    "benchmark": {"construction": "数据怎么采集和标注", "scale": "规模", "task": "子任务", "finding": "主要发现"},
    "empirical": {"procedure": "研究步骤", "finding": "主要发现"},
    "theory": {"model": "模型设定", "assumption": "关键假设", "result": "推出的结论"},
    "survey": {"taxonomy": "分类框架", "coverage": "覆盖范围", "finding": "主要观点"},
}
ALL_PARTS = {k: v for kinds in PARTS.values() for k, v in kinds.items()}
LIMITS = {"data": 20, "parts": 24, "baselines": 60, "metrics": 20, "results": 16, "ablations": 16,
          "contributions": 8, "limitations": 8, "scores": 12}
SCORE_ROWS = 40   # models in one score table
HAN = re.compile(r"[\u4e00-\u9fff]")
MATH = re.compile(r"\$\$.+?\$\$|\$[^$\n]+?\$", re.S)


class StudyError(ValueError):
    """The answer cannot be used; the message is given back on the next round."""


# --------------------------------------------------------------------------
# The paper, in the forms the checks compare against
# --------------------------------------------------------------------------

GREEK = dict(zip("αβγδεζηθικλμνξοπρστυφχψωςϵϑϕ",
                 "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon "
                 "phi chi psi omega sigma epsilon theta phi".split()))
# Font and text wrappers a name may carry in the paper's LaTeX: \text{NLL}_{\text{act}} is the name NLL_act.
WRAPPERS = re.compile(r"\\(?:text(?:rm|bf|it|sf|tt)?|math(?:rm|bf|it|sf|tt|cal|bb|scr|frak)|operatorname|boldsymbol|bm|rm|bf|it)(?![a-z])")


def _letters(text: str) -> str:
    """Lower-case letters and digits only, Greek letters spelt out (Ψ and \\Psi are both psi)."""
    text = WRAPPERS.sub("", (text or "").casefold())
    text = "".join(GREEK.get(ch, ch) for ch in text)
    return re.sub(r"[^0-9a-z]", "", text)


NUMBER = re.compile(r"(?<![\w.])-?\d[\d,]*(?:\.\d+)?")
# A number in scientific notation as tables print it: 5.9*10^{-2}, 5.9 \\times 10^{-2}, 3\\cdot 10^{-4}, 5.9×10^-2, 5.9e-2.
SCIENTIFIC = re.compile(r"(\d+(?:\.\d+)?)\s*(?:(?:\*|×|·|\\times|\\cdot|x)\s*10\^\{?[-−]?|[eE][-−]?)(\d+)\}?")


LEADING_DOT = re.compile(r"(?<![\w.])\.(?=\d)")


def _tokens(text: str) -> List[str]:
    """The numbers a text writes, without thousands commas and signs: "1,234.5" is 1234.5, "-0.62" is 0.62."""
    out = []
    # LaTeX spacing inside a number: 1{,}000{,}000 and 1\,000\,000.
    text = re.sub(r"(?<=\d)(?:\{,\}|\\,)(?=\d)", lambda m: "," if "{" in m.group(0) else "", text or "")
    text = LEADING_DOT.sub("0.", text)          # .769 is 0.769
    for raw in NUMBER.findall(text):
        raw = raw.lstrip("-").rstrip(",")
        if re.fullmatch(r"\d{1,3}(?:,\d{3})+(?:\.\d+)?", raw):
            out.append(raw.replace(",", ""))
        else:
            out.extend(p for p in raw.split(",") if p)
    return out


def _forms(token: str) -> set:
    """A number and the ways an answer may write it: 12.50 as 12.5, 0.5 as .5 and 50 (a share as a percentage)."""
    forms = {token}
    if "." in token:
        whole, frac = token.split(".", 1)
        forms.add(whole + ("." + frac.rstrip("0") if frac.rstrip("0") else ""))
    return forms


class Paper:
    def __init__(self, doc: Dict[str, Any]):
        self.doc = doc
        self.source = doc.get("source", "html")
        text = doc["text"]
        self.letters = _letters(text)
        self.numbers = set()
        for token in _tokens(text):
            self.numbers |= _forms(token)
        # 10^{-5} may be written 0.00001.
        for power in re.findall(r"10\^\{?[-−](\d)\}?", text):
            self.numbers |= _forms("0." + "0" * (int(power) - 1) + "1")
        # 3\cdot 10^{-4} may be written 0.0003.
        for mantissa, power in re.findall(r"(\d+(?:\.\d+)?)\s*(?:\\cdot|\\times|·|×)\s*10\^\{?[-−](\d{1,2})\}?", text):
            value = format(Decimal(mantissa).scaleb(-int(power)), "f")
            self.numbers |= _forms(value)
        # "1.2 million" may be written "120 万" in Chinese; "35%" as 0.35 is not accepted (write it as printed).
        for figure, unit in re.findall(r"(\d+(?:\.\d+)?)\s*(thousand|million|billion|[KMB])\b", text):
            value = float(figure) * {"thousand": 1e3, "K": 1e3, "million": 1e6, "M": 1e6, "billion": 1e9, "B": 1e9}[unit]
            for scale in (1, 1e4, 1e8):
                if value >= scale:
                    self.numbers |= _forms(f"{value / scale:.6f}".rstrip("0").rstrip("."))
        self.marks = {s["mark"].casefold() for s in doc.get("sections", [])}
        # Tables that share a label (a "Table 2" in the appendix too) are looked up together.
        self.tables: Dict[str, Dict[str, Any]] = {}
        for t in doc.get("tables", []):
            if t.get("label"):
                key = re.sub(r"\s+", " ", t["label"]).casefold()
                held = self.tables.setdefault(key, {"label": t["label"], "rows": []})
                held["rows"] = held["rows"] + list(t.get("rows") or [])
        self.tex = [_even(e["tex"]) for e in doc.get("equations", [])] + [_even(t) for t in doc.get("inline_math", [])]
        # Each line of an aligned group on its own too ("r(t) \\ =e^{...}" is the line r(t)=e^{...}).
        for e in doc.get("equations", []):
            lines: List[str] = []
            for piece in re.split(r"\\\\", e["tex"]):
                piece = piece.replace("\\displaystyle", "").strip()
                if not piece:
                    continue
                if lines and (re.match(r"(=|<|>|:=|\\[lg]eq?\b|\\approx)", piece) or re.search(r"(=|:=)$", lines[-1])):
                    lines[-1] += piece
                else:
                    lines.append(piece)
            if len(lines) > 1:
                self.tex += [_even(line) for line in lines]

    def has(self, name: str) -> bool:
        wanted = _letters(name)
        return bool(wanted) and wanted in self.letters

    def copied(self, sentence: str) -> float:
        letters = _letters(sentence)
        runs = [letters[i:i + RUN] for i in range(0, max(len(letters) - RUN + 1, 0), 2)]
        return sum(run in self.letters for run in runs) / len(runs) if runs else 0.0

    def where(self, place: str) -> bool:
        place = (place or "").strip()
        if not place:
            return False
        # Several places: "§3.1, Table 1", "pp. 4; 6".
        places = [p.strip() for p in re.split(r"\s*[,;]\s*|\s+and\s+", place) if p.strip()]
        if len(places) > 1:
            return all(self.where(p) for p in places)
        if self.source == "pdf":
            match = re.fullmatch(r"pp?\.?\s*(\d+)", place)
            return bool(match) and 1 <= int(match.group(1)) <= self.doc.get("pages", 0)
        key = place.lstrip("§").strip().casefold()
        # "V-A2" for the heading the paper numbers "V-A 2".
        if key in self.marks or key.rstrip(".") in self.marks or re.sub(r"\s+", "", key) in {re.sub(r"\s+", "", m) for m in self.marks}:
            return True
        # "Figure 1" when the paper has a figure of that number.
        figure = re.fullmatch(r"(?:figure|fig\.)\s*([a-z]?\d+(?:\.\d+)?)", key)
        if figure:
            return re.search(r"\bFig(?:ure|\.)\s*" + re.escape(figure.group(1)) + r"\b", self.doc["text"], re.I) is not None
        return re.sub(r"\s+", " ", key) in self.tables or bool(re.fullmatch(r"(appendix|abstract)\b.*", key))

    def table_key(self, label: str) -> Optional[str]:
        """The label of the table an answer names: "Table 3, Panel A" and "Table VII (k=25)" are Table 3 and Table VII."""
        key = re.sub(r"\s+", " ", (label or "").strip()).casefold()
        if key in self.tables:
            return key
        head = re.match(r"(table|tab\.)\s*([0-9]+[a-z]?|[ivxlc]+)\b", key)
        if head:
            short = f"table {head.group(2)}"
            if short in self.tables:
                return short
        return None

    def table_cells(self, label: str) -> List[List[str]]:
        """The numbers of each cell of one table, cell by cell."""
        table = self.tables.get(re.sub(r"\s+", " ", (label or "").strip()).casefold())
        return [_tokens(cell) for row in (table or {}).get("rows", []) for cell in row]

    @property
    def sentences(self) -> List[List[str]]:
        """The numbers of each line of the text, line by line."""
        return [_tokens(line) for line in self.doc["text"].splitlines()]

    def table_numbers(self, label: str) -> Optional[set]:
        table = self.tables.get(re.sub(r"\s+", " ", (label or "").strip()).casefold())
        if table is None:
            return None
        found = set()
        for row in table["rows"]:
            for cell in row:
                for token in _tokens(cell):
                    found |= _forms(token)
        return found


def _even(tex: str) -> str:
    """LaTeX with what does not change an equation taken out: spacing, \\left and \\right, braces around one sign."""
    tex = re.sub(r"\\(?:left|right|big|Big|bigg|Bigg)[lr]?(?![a-zA-Z])", "", tex or "")
    # Stacked limits of a sum: \sum_{\begin{subarray}{c}a\\b\end{subarray}} is \sum_{a,b}.
    tex = re.sub(r"\\begin\{subarray\}\{?[lcr]\}?|\\end\{subarray\}", "", tex)
    tex = re.sub(r"\\(?:,|;|!|:|quad|qquad|displaystyle|textstyle|nonumber|notag)(?![a-zA-Z])", "", tex)
    tex = re.sub(r"\\(?:mathrm|text|operatorname|mathit|textit|textrm)\{([^{}]*)\}", r"\1", tex)
    tex = re.sub(r"\s+", "", tex)
    for _ in range(3):
        tex = re.sub(r"\{([^{}])\}", r"\1", tex)
    return tex.rstrip(".,;")


def _signs(tex: str) -> Tuple[List[str], List[str]]:
    """The signs (+ - = < >) and the numbers of an equation, in order."""
    return [c for c in tex if c in "+-=<>"], re.findall(r"\d+", tex)


def equation_known(tex: str, paper: Paper) -> bool:
    wanted = _even(tex)
    if not wanted:
        return False
    for known in paper.tex:
        if wanted == known or (len(wanted) > 12 and wanted in known):
            return True
        # Close enough to allow a brace or a spacing written differently, but with the same signs and numbers:
        # a dropped minus or a missing term changes the equation.
        if abs(len(known) - len(wanted)) <= 0.2 * len(wanted) and difflib.SequenceMatcher(None, wanted, known).ratio() >= EQUATION_MATCH \
                and _signs(wanted) == _signs(known):
            return True
    # A long equation the paper splits over rows (an align): its parts may each be one of the paper's.
    parts = [p for p in re.split(r"\\\\|&", wanted) if len(p) > 3]
    return len(parts) > 1 and all(equation_known(p, paper) for p in parts)


# --------------------------------------------------------------------------
# Checks on the parts of an answer
# --------------------------------------------------------------------------

# The kinds of link under `code`: the authors' code, the authors' data, and other people's work.
CODE_KINDS = ("links", "data_links", "third_party")


def _text(raw: Dict[str, Any], key: str) -> str:
    value = raw.get(key)
    if value is None:
        return ""
    if not isinstance(value, str):
        raise StudyError(f"{key} must be a string")
    return value.strip()


def _numbers_ok(text: str, paper: Paper, where: str) -> None:
    plain = MATH.sub(" ", text)
    missing = [t for t in _tokens(plain) if len(t) >= 2 and not (_forms(t) & paper.numbers)]
    if missing:
        raise StudyError(f"{where}: numbers not written in the paper: {', '.join(dict.fromkeys(missing))}")


# Remarks about the reading itself ("the text file has no appendix"): readers see the breakdown, not the file it was read from.
PROCESS_REMARK = re.compile(
    r"(?:not|n't)\s+(?:be\s+)?(?:in|included in|present in|part of|available in|found in)\s+the\s+(?:provided|supplied|local)\s+text"
    r"|\bthe\s+(?:provided|supplied|local)\s+text(?:\s+file)?\b|\btext\s+files?\s+(?:provided|supplied|used for)|\b(?:provided|supplied)\s+text\s+file"
    r"|\bin\s+the\s+text\s+(?:provided|supplied|used here)\b|\bfrom\s+the\s+(?:supplied|provided)\s+text|for\s+this\s+reading\b|text\s+this\s+answer\s+is\s+based\s+on"
    r"|\bcontains\s+no\s+appendix|text\s+file\s+(?:contains|ends|has)|(?:missing\s+from|not\s+legible\s+in|garbled\s+in)\s+the\s+(?:extracted|PDF)\s+text"
    r"|\b(?:provided|input)\s+file\b(?!s)|only\s+as\s+a\s+caption|\bthe\s+code\s+field\b|提供的文本|代码字段|在文本中只有标题|(?<![版基])本文本(?!身)|文本文件(?:中|里)?(?:没有|不包含|未包含)|不在文本文件|本次提供|本地文本|在提取(?:的)?文本中|PDF ?文本中.{0,12}(?:乱|不完整|打散)", re.I)


def _no_process_remark(text: str, where: str) -> None:
    if PROCESS_REMARK.search(text):
        raise StudyError(f"{where}: says what the text you were given lacks; readers see only the paper. Write what the paper says, "
                         "e.g. \"the paper gives this in Appendix A\", or leave it out")


def _pair(raw: Dict[str, Any], key: str, where: str, paper: Paper, required: bool = False, rich: bool = False) -> Tuple[str, str]:
    zh, en = _text(raw, f"{key}_zh"), _text(raw, f"{key}_en")
    if bool(zh) != bool(en):
        raise StudyError(f"{where}{key}_zh and {key}_en: give both or neither")
    if required and not zh:
        raise StudyError(f"{where}{key}_zh is empty")
    if zh and not HAN.search(MATH.sub("", zh)):
        raise StudyError(f"{where}{key}_zh is not in Chinese")
    if en and HAN.search(en):
        raise StudyError(f"{where}{key}_en has Chinese in it")
    limit = RICH_MAX if rich else TEXT_MAX
    if len(zh) > limit or len(en) > limit * 2:
        raise StudyError(f"{where}{key} is too long")
    for name, text in ((f"{key}_zh", zh), (f"{key}_en", en)):
        _numbers_ok(text, paper, f"{where}{name}")
        _no_process_remark(text, f"{where}{name}")
        if "$" in MATH.sub("", text):
            raise StudyError(f"{where}{name}: a $ without its partner: an equation stands between $$ and $$, a symbol between $ and $; write an amount of money as USD 2, not $2")
        for match in MATH.finditer(text):
            body = match.group(0).strip("$").strip()
            plain = re.sub(r"\\[{}]", "", body)  # \{ and \} are printed braces, not groups
            if not body or plain.count("{") != plain.count("}") or HAN.search(body):
                raise StudyError(f"{where}{name}: not a LaTeX formula: {body[:50]}")
    if rich and zh.count("$$") != en.count("$$"):
        raise StudyError(f"{where}{key}: the Chinese and the English text must carry the same equations")
    return zh, en


def _zh_en(entry: Any, where: str, paper: Paper) -> Tuple[str, str]:
    """An entry written {"zh": ..., "en": ...}."""
    if not isinstance(entry, dict):
        raise StudyError(f"{where} must be {{\"zh\": ..., \"en\": ...}}")
    return _pair({"text_zh": entry.get("zh"), "text_en": entry.get("en")}, "text", f"{where}.", paper, required=True)


# Lists where only the first few matter: a longer one is cut, not sent back. Data sets, baselines and model
# parts are never cut (the strongest-baseline check needs every baseline).
CUT = {"contributions", "limitations", "results", "ablations", "metrics", "scores"}


def _list(raw: Dict[str, Any], key: str) -> List[Any]:
    value = raw.get(key) or []
    if isinstance(value, list) and key in CUT:
        return value[:LIMITS.get(key, 30)]
    if not isinstance(value, list) or len(value) > LIMITS.get(key, 30):
        raise StudyError(f"{key} must be a list of at most {LIMITS.get(key, 30)}")
    return value


def _name(value: Any, where: str, paper: Paper) -> str:
    name = value.strip() if isinstance(value, str) else ""
    if not name or len(name) > NAME_MAX:
        raise StudyError(f"{where}: a name is missing or too long")
    if not paper.has(name):
        raise StudyError(f"{where}: not written in the paper: {name} (write the name as the paper does)")
    return name


SETTING = re.compile(r"[A-Za-zα-ωΑ-Ω]{1,3}\s*=\s*[-−]?\d[\d.,]*%?")


def _setting_name(value: Any, where: str, paper: Paper) -> str:
    """A data set or metric of a result, which may join the paper's names and a setting: "ECL, h=192" passes when the
    paper prints ECL and 192; every part must be in the paper."""
    try:
        return _name(value, where, paper)
    except StudyError:
        name = value.strip() if isinstance(value, str) else ""
        parts = [x.strip() for x in re.split(r"[,;|()]", name) if x.strip()]
        if len(parts) < 2:
            raise
        for part in parts:
            if paper.has(part):
                continue
            if SETTING.fullmatch(part) and all(_forms(t) & paper.numbers for t in _tokens(part)):
                continue
            raise StudyError(f"{where}: not written in the paper: {part} (in {name}; write each part as the paper does)")
        return name


def _quote(value: Any, where: str, paper: Paper) -> str:
    quote = value.strip() if isinstance(value, str) else ""
    if len(_letters(quote)) < 12:
        raise StudyError(f"{where}: copy the paper's sentence")
    share = paper.copied(quote)
    if share < COPIED:
        raise StudyError(f"{where}: not the paper's own sentence (only {share:.0%} of it is in the text): copy it as written")
    return quote[:600]


def _where(value: Any, where: str, paper: Paper) -> str:
    place = value.strip() if isinstance(value, str) else ""
    if not paper.where(place):
        hint = 'a page, "p. 6"' if paper.source == "pdf" else 'a section number as the paper numbers it ("§4.1"), or "Table 2"'
        raise StudyError(f"{where}: where must be {hint} (got {place or 'nothing'})")
    return place


def _rich_equations(text: str, paper: Paper, where: str) -> None:
    if paper.source != "html":
        return
    for match in re.finditer(r"\$\$(.+?)\$\$", text, re.S):
        if not equation_known(match.group(1), paper):
            raise StudyError(f"{where}: an equation that is not one of the paper's: {match.group(1).strip()[:60]} "
                             "(copy the LaTeX of the paper's equation, or describe it in words)")


def _data(entry: Any, n: int, paper: Paper) -> Dict[str, Any]:
    where = f"data[{n}]"
    if not isinstance(entry, dict):
        raise StudyError(f"{where} must be an object")
    out: Dict[str, Any] = {"name": _name(entry.get("name"), f"{where}.name", paper)}
    out["written"] = _quote(entry.get("written"), f"{where}.written", paper)
    out["where"] = _where(entry.get("where"), f"{where}.where", paper)
    kind = str(entry.get("kind") or "").strip()
    if kind not in KINDS:
        raise StudyError(f"{where}.kind must be one of {', '.join(KINDS)}")
    out["kind"] = kind
    for key in ("provides", "market", "assets", "size", "split"):
        zh, en = _pair(entry, key, f"{where}.", paper, required=key == "provides")
        if zh:
            out[f"{key}_zh"], out[f"{key}_en"] = zh, en
    frequency = str(entry.get("frequency") or "").strip()
    if frequency not in FREQUENCIES:
        raise StudyError(f"{where}.frequency must be one of {', '.join(f for f in FREQUENCIES if f)} or \"\"")
    out["frequency"] = frequency
    period = _text(entry, "period")
    if period:
        _numbers_ok(period, paper, f"{where}.period")
        out["period"] = period
    uses = entry.get("use") or []
    if not isinstance(uses, list) or not uses or any(u not in USES for u in uses):
        raise StudyError(f"{where}.use must be a list of {', '.join(USES)}")
    out["use"] = list(dict.fromkeys(uses))
    origin = str(entry.get("origin") or "").strip()
    if origin not in ORIGINS:
        raise StudyError(f"{where}.origin must be one of {', '.join(ORIGINS)}")
    out["origin"] = origin
    public = entry.get("public")
    if public not in (True, False, None):
        raise StudyError(f"{where}.public must be true, false or null")
    out["public"] = public
    provider = _text(entry, "provider")
    if provider:
        # Several providers: "BaoStock, AKShare; yfinance". Each must be named in the paper.
        names = [p.strip() for p in re.split(r"\s*[,;，；、]\s*|\s+and\s+", provider) if p.strip()]
        out["provider"] = ", ".join(_name(name, f"{where}.provider", paper) for name in names)
    link = _text(entry, "link")
    if link:
        if not re.match(r"https?://", link) or not paper.has(re.sub(r"^https?://(www\.)?", "", link).rstrip("/")):
            raise StudyError(f"{where}.link must be a link the paper prints")
        out["link"] = link
    return out


def _part(entry: Any, n: int, kinds: Dict[str, str], paper: Paper) -> Dict[str, Any]:
    where = f"parts[{n}]"
    if not isinstance(entry, dict):
        raise StudyError(f"{where} must be an object")
    kind = str(entry.get("kind") or "").strip()
    if kind not in kinds:
        raise StudyError(f"{where}.kind must be one of {', '.join(kinds)} for this paper")
    name_zh, name_en = _pair(entry, "name", f"{where}.", paper, required=True)
    zh, en = _pair(entry, "body", f"{where}.", paper, required=True, rich=True)
    _rich_equations(zh, paper, f"{where}.body_zh")
    return {"kind": kind, "name_zh": name_zh, "name_en": name_en, "body_zh": zh, "body_en": en}


def _value(cell: str) -> Optional[float]:
    """The first number a table cell prints, with its sign: "$-$ 15.8" is -15.8, "0.208 $\\pm$ 0.059" is 0.208."""
    text = re.sub(r"\\(?:mathbf|textbf|underline|bm)\{([^{}]*)\}", r"\1", (cell or "").replace("$", ""))
    text = LEADING_DOT.sub("0.", text)
    match = re.match(r"\s*([-−]?)\s*(\d[\d,]*(?:\.\d+)?)\s*(?:%|\\%)?(?:\s*(?:±|\\pm|\(|\[|\*|∗|†|‡)|\s*$)", text)
    if not match:
        return None
    number = match.group(2).replace(",", "")
    return -float(number) if match.group(1) else float(number)


def _same(a: str, b: str) -> bool:
    """Two names for one method: "PTO (predict-then-optimize)" and "PTO", "same-pool equal weight" and "Equal weight"."""
    def forms(name):
        return {f for f in (_letters(name), _letters(re.sub(r"\s*\([^)]*\)", "", name or ""))) if f}
    for x in forms(a):
        for y in forms(b):
            if x == y or (len(min(x, y, key=len)) >= 4 and (x in y or y in x)):
                return True
    return False


def _blocks(rows: List[List[str]]) -> Tuple[List[List[List[str]]], int]:
    """A table's rows in blocks that are compared on their own, and the column that names each row.

    Blocks are separated by one-cell headings ("Panel A: CSI 300"). A table whose first column names a group only on the
    group's first row (AMZN, then rows without it) has that column filled in, and each group is its own block."""
    width = max((len(r) for r in rows), default=0)
    full = [r for r in rows if len(r) == width]
    short = [r for r in rows if len(r) == width - 1 and sum(bool(c.strip()) for c in r) > 1]
    grouped = bool(short) and len(full) >= 2
    blocks, block, group = [], [], None
    for cells in rows:
        if sum(bool(c.strip()) for c in cells) <= 1:
            if block:
                blocks.append(block)
            block = []
            continue
        if grouped:
            if len(cells) == width - 1:
                cells = [group or ""] + list(cells)
            elif cells[0] != group:
                if block:
                    blocks.append(block)
                block, group = [], cells[0]
        block.append(cells)
    if block:
        blocks.append(block)
    return blocks, 1 if grouped else 0


def stronger_rows(paper: Paper, table: str, ours: str, base: str, better: str, baselines: List[Any],
                  base_name: str = "") -> str:
    """The compared methods that beat the chosen baseline in its column of the table, as "LCGLN 0.137", or "".

    It looks only at rows the answer lists as baselines, so the paper's own variants and ablations do not count. The
    baseline's row is found by its name and its number; the paper's row by its number on a row that is not a baseline.
    A panel that again has a row for the paper's method and one for the chosen baseline is another data set and is left out."""
    found = paper.tables.get(re.sub(r"\s+", " ", (table or "").strip()).casefold())
    want_ours, want_base = _value(ours), _value(base)
    if not found or want_ours is None or want_base is None:
        return ""
    blocks, name_col = _blocks(found["rows"])
    if not blocks:
        return ""
    names = [b for b in baselines if isinstance(b, str)]
    listed = lambda name: any(_same(name, b) for b in names)
    width = max(len(r) for rows in blocks for r in rows)
    for col in range(name_col + 1, width):
        def hits(want, keep):
            return [(b, i) for b, rows in enumerate(blocks) for i, r in enumerate(rows)
                    if col < len(r) and (v := _value(r[col])) is not None and abs(abs(v) - abs(want)) < 1e-9 and keep(r[name_col])]
        ours_at = hits(want_ours, lambda n: not listed(n))
        base_at = hits(want_base, (lambda n: _same(n, base_name)) if base_name else listed)
        if not ours_at or not base_at:
            continue
        pairs = [(o, q) for o in ours_at for q in base_at if o[0] == q[0]]
        if not pairs:
            continue
        (ob, oi), (bb, bi) = pairs[0]
        ours_label, base_label = blocks[ob][oi][name_col], blocks[bb][bi][name_col]
        if sum(_letters(r[name_col]) == _letters(base_label) for r in blocks[bb]) > 1:
            return ""   # the same method twice in one block: sub-tables stacked without headings, columns not comparable
        chosen = _value(blocks[bb][bi][col])
        out = []
        for b, rows in enumerate(blocks):
            labels = [r[name_col] for r in rows]
            if b != ob and any(_same(n, ours_label) for n in labels) and any(_same(n, base_label) for n in labels):
                continue
            for i, r in enumerate(rows):
                if (b, i) in ((ob, oi), (bb, bi)) or col >= len(r) or not listed(r[name_col]):
                    continue
                value = _value(r[col])
                if value is not None and ((value > chosen) if better == "higher" else (value < chosen)):
                    out.append(f"{r[name_col].strip()} {r[col].replace('$', '').strip()}")
        return ", ".join(dict.fromkeys(out))
    return ""


MAX_PROBLEMS = 12   # problems reported back at once, so one more attempt can fix them all


def validate(raw: Any, meta: Dict[str, Any], doc: Dict[str, Any]) -> Dict[str, Any]:
    """What to keep for this paper, or StudyError listing every problem found (up to MAX_PROBLEMS)."""
    if not isinstance(raw, dict):
        raise StudyError("the answer is not a JSON object")
    title = _letters(raw.get("title"))
    # A later version may retitle the paper: the title printed at the top of the full text counts too.
    if title not in (_letters(meta.get("title")), _letters(doc.get("title"))) and not (
            len(title) >= 20 and title in _letters(doc["text"][:3000])):
        raise StudyError("title does not match the paper with this id: copy it exactly")
    paper = Paper(doc)
    problems: List[str] = []

    def soft(fn, default=None):
        try:
            return fn()
        except StudyError as error:
            problems.append(str(error))
            return default

    def each(key, fn):
        """fn(n, entry) for every entry of raw[key]; a bad entry is reported and left out."""
        got = []
        for n, entry in enumerate(soft(lambda: _list(raw, key), []) or []):
            value = soft(lambda: fn(n, entry))
            if value is not None:
                got.append(value)
        return got

    paper_type = meta.get("paper_type") if meta.get("paper_type") in PARTS else "method"
    out: Dict[str, Any] = {"type": paper_type}
    out["question_zh"], out["question_en"] = soft(lambda: _pair(raw, "question", "", paper, required=True), ("", ""))

    task = raw.get("task") or {}
    out["task"] = {}
    if not isinstance(task, dict):
        problems.append("task must be an object")
        task = {}
    for key in ("input", "output", "horizon"):
        zh, en = soft(lambda: _pair(task, key, "task.", paper, required=key != "horizon"), ("", ""))
        if zh:
            out["task"][f"{key}_zh"], out["task"][f"{key}_en"] = zh, en

    out["data"] = each("data", lambda n, entry: _data(entry, n, paper))
    # A framework or system paper that reports no experiment may use no data at all.
    if not raw.get("data") and paper_type not in ("theory", "survey") and (raw.get("results") or raw.get("scores")):
        problems.append("data is empty: list every data set the paper uses")

    kinds = PARTS[paper_type]
    out["parts"] = each("parts", lambda n, entry: _part(entry, n, kinds, paper))
    if not raw.get("parts"):
        problems.append(f"parts is empty: describe the paper's {', '.join(kinds)}")

    for key in ("contributions", "limitations"):
        items = each(key, lambda n, entry, key=key: dict(zip(("zh", "en"), _zh_en(entry, f"{key}[{n}]", paper))))
        if items:
            out[key] = items
    if not raw.get("contributions"):
        problems.append("contributions is empty: list what the paper says it adds")

    baselines = each("baselines", lambda n, b: _name(b, f"baselines[{n}]", paper))
    if baselines:
        out["baselines"] = list(dict.fromkeys(baselines))

    def metric(n, entry):
        if not isinstance(entry, dict):
            raise StudyError(f"metrics[{n}] must be an object")
        name = _name(entry.get("name"), f"metrics[{n}].name", paper)
        zh, en = _pair(entry, "how", f"metrics[{n}].", paper, required=True, rich=True)
        return {"name": name, "how_zh": zh, "how_en": en}
    metrics = each("metrics", metric)
    if metrics:
        out["metrics"] = metrics

    def table_of(table, where):
        """The table's key and numbers (HTML), or (None, None) for a PDF, whose numbers are checked against the whole text."""
        tkey = paper.table_key(table) if paper.source == "html" else None
        cells = paper.table_numbers(tkey) if tkey else None
        if paper.source == "html" and cells is None:
            raise StudyError(f"{where}.table must name one of the paper's tables as it labels them (\"Table 2\"), got {table or 'nothing'}")
        return tkey, cells

    def printed(value, where, table, tkey, cells):
        """A number as the table prints it, checked against that table (HTML) or the paper (PDF)."""
        tokens = _tokens(value)
        sci = SCIENTIFIC.fullmatch(value.replace("$", "").strip())
        if sci:
            # 5.9*10^{-2}: the mantissa and the power stand together in one cell (or one sentence of a PDF).
            mantissa, power = sci.group(1), sci.group(2)
            places = paper.table_cells(tkey) if paper.source == "html" else paper.sentences
            if not any(mantissa in got and power in got for got in places):
                raise StudyError(f"{where}: {value} is not in {table or 'the paper'}")
            return value
        spread = re.fullmatch(r"[-−]?\d[\d.,]*\s*(?:±|\\pm|\+/-)\s*\d[\d.,]*", value.replace("$", "").strip())
        # 0/2,400: a count out of a total, as a table prints it.
        ratio = re.fullmatch(r"\d[\d.,]*\s*/\s*\d[\d.,]*", value.replace("$", "").strip())
        if len(tokens) != 1 and not ((spread or ratio) and len(tokens) == 2):
            raise StudyError(f"{where} must be one number as printed (or a mean ± spread, 1.40±0.22, or a count, 0/2,400)")
        pool = cells if cells is not None else paper.numbers
        if not all(_forms(token) & pool for token in tokens):
            raise StudyError(f"{where}: {value} is not in {table or 'the paper'}")
        return value

    def result(n, entry):
        where = f"results[{n}]"
        if not isinstance(entry, dict):
            raise StudyError(f"{where} must be an object")
        table = _text(entry, "table")
        row = {"table": table, "dataset": _setting_name(entry.get("dataset"), f"{where}.dataset", paper),
               "metric": _setting_name(entry.get("metric"), f"{where}.metric", paper)}
        tkey, cells = table_of(table, where)
        for key in ("ours", "baseline_value"):
            row[key] = printed(_text(entry, key), f"{where}.{key}", table, tkey, cells)
        row["baseline"] = _name(entry.get("baseline"), f"{where}.baseline", paper)
        better = _text(entry, "better")
        if better not in ("higher", "lower"):
            raise StudyError(f'{where}.better must be "higher" or "lower": which way the metric improves')
        row["better"] = better
        if paper.source == "html":
            stronger = stronger_rows(paper, tkey, row["ours"], row["baseline_value"], better, _list(raw, "baselines"),
                                     row["baseline"])
            if stronger:
                raise StudyError(f"{where}.baseline: {row['baseline']} ({row['baseline_value']}) is not the strongest baseline in "
                                 f"{table}: in the same column {stronger} does better. Name the best compared method on this metric")
        return row
    if paper_type == "benchmark":
        # A benchmark has no method of its own to set against a baseline: every evaluated model's score instead.
        def score(n, entry):
            where = f"scores[{n}]"
            if not isinstance(entry, dict):
                raise StudyError(f"{where} must be an object")
            table = _text(entry, "table")
            group = {"table": table, "dataset": _setting_name(entry.get("dataset"), f"{where}.dataset", paper),
                     "metric": _setting_name(entry.get("metric"), f"{where}.metric", paper)}
            better = _text(entry, "better")
            if better not in ("higher", "lower"):
                raise StudyError(f'{where}.better must be "higher" or "lower": which way the metric improves')
            group["better"] = better
            tkey, cells = table_of(table, where)
            rows = entry.get("rows")
            if not isinstance(rows, list) or not 2 <= len(rows) <= SCORE_ROWS:
                raise StudyError(f"{where}.rows must list every model the table scores, at least 2 and at most {SCORE_ROWS}")
            got = []
            for k, r in enumerate(rows):
                if not isinstance(r, dict):
                    raise StudyError(f"{where}.rows[{k}] must be an object")
                if re.fullmatch(r"\s*(?:[-–—]+|n/?a|N/?A|)\s*", str(r.get("value") or "")):
                    continue   # the table gives this model no number here
                got.append({"model": _name(r.get("model"), f"{where}.rows[{k}].model", paper),
                            "value": printed(_text(r, "value"), f"{where}.rows[{k}].value", table, tkey, cells)})
            if len(got) < 2:
                raise StudyError(f"{where}.rows must list every model the table scores, at least 2 with a number")
            if len({_letters(r["model"]) for r in got}) < len(got):
                raise StudyError(f"{where}.rows: a model is listed twice; one row per model")
            group["rows"] = got
            return group
        scores = each("scores", score)
        if scores:
            out["scores"] = scores
        elif not raw.get("scores") and raw.get("data"):
            problems.append("scores is empty: give every evaluated model's score from the main results tables")
    else:
        results = each("results", result)
        if results:
            out["results"] = results

    def ablation(n, entry):
        if not isinstance(entry, dict):
            raise StudyError(f"ablations[{n}] must be an object")
        zh, en = _pair(entry, "change", f"ablations[{n}].", paper, required=True)
        effect_zh, effect_en = _pair(entry, "effect", f"ablations[{n}].", paper, required=True)
        return {"change_zh": zh, "change_en": en, "effect_zh": effect_zh, "effect_en": effect_en}
    ablations = each("ablations", ablation)
    if ablations:
        out["ablations"] = ablations

    zh, en = soft(lambda: _pair(raw, "setup", "", paper), ("", ""))
    if zh:
        out["setup_zh"], out["setup_en"] = zh, en

    def code_part():
        code = raw.get("code") or {}
        if not isinstance(code, dict) or code.get("public") not in (True, False, None):
            raise StudyError("code must be {\"public\": true/false/null, \"links\": [...], \"data_links\": [...], \"third_party\": [...]}")
        kept = {}
        for key in CODE_KINDS:
            links = [l.strip() for l in (code.get(key) or []) if isinstance(l, str) and l.strip()]
            for link in links:
                if not paper.has(re.sub(r"^https?://(www\.)?", "", link).rstrip("/")):
                    raise StudyError(f"code.{key}: not a link the paper prints: {link}")
            kept[key] = links
        # `public` is about the authors' own code: someone else's repository says nothing about it.
        out["code"] = {"public": True if kept["links"] else code.get("public"), **{k: v for k, v in kept.items() if v or k == "links"}}
        if code.get("on_request") is True and not kept["links"]:
            out["code"].update(public=None, on_request=True)  # neither released nor refused
    soft(code_part)

    def llm_part():
        llm = raw.get("llm")
        if llm:
            if not isinstance(llm, dict) or llm.get("adaptation") not in ADAPTATIONS:
                raise StudyError(f"llm.adaptation must be one of {', '.join(ADAPTATIONS)}")
            out["llm"] = {"adaptation": llm["adaptation"],
                          "base_models": [_name(m, f"llm.base_models[{n}]", paper) for n, m in enumerate(llm.get("base_models") or [])],
                          "eval_sets": [_name(m, f"llm.eval_sets[{n}]", paper) for n, m in enumerate(llm.get("eval_sets") or [])]}
    soft(llm_part)

    def backtest_part():
        backtest = raw.get("backtest")
        if backtest not in (True, False):
            raise StudyError("backtest must be true or false")
        out["backtest"] = backtest
        notes = raw.get("backtest_notes") or {}
        if not backtest:
            if notes:
                raise StudyError("backtest_notes: give them only when backtest is true")
            return
        if not isinstance(notes, dict) or set(notes) != set(BACKTEST):
            raise StudyError(f"backtest_notes must answer exactly {', '.join(BACKTEST)}")
        out["backtest_notes"] = {}
        for key in BACKTEST:
            def note_part(key=key):
                note = notes[key]
                if not isinstance(note, dict) or note.get("stated") not in (True, False):
                    raise StudyError(f"backtest_notes.{key} must be {{\"stated\": true/false, ...}}")
                if note["stated"]:
                    zh, en = _zh_en(note, f"backtest_notes.{key}", paper)
                    out["backtest_notes"][key] = {"stated": True, "zh": zh, "en": en,
                                                  "quote": _quote(note.get("quote"), f"backtest_notes.{key}.quote", paper),
                                                  "where": _where(note.get("where"), f"backtest_notes.{key}.where", paper)}
                else:
                    out["backtest_notes"][key] = {"stated": False}
            soft(note_part)
    soft(backtest_part)

    if problems:
        shown = problems[:MAX_PROBLEMS]
        more = f"\n(and {len(problems) - len(shown)} more of the same kinds)" if len(problems) > len(shown) else ""
        head = f"{len(problems)} problems; fix every one:\n- " if len(problems) > 1 else ""
        raise StudyError(head + "\n- ".join(shown) + more)
    out["equations_from"] = "html" if paper.source == "html" else "pdf"
    return out


# --------------------------------------------------------------------------
# Instructions
# --------------------------------------------------------------------------

LAYOUT = r"""
Layout of every body_zh / body_en and how_zh / how_en (shown on a web page that typesets LaTeX):
- Short paragraphs with one blank line between them, one thing to a paragraph.
- An equation the paper prints for this part stands in a paragraph of its own between $$ and $$. Copy the paper's LaTeX:
  the text gives every equation as $$...$$ with the author's own LaTeX, so copy it from there, symbol for symbol. Never
  write an equation the paper does not print; when in doubt describe it in words.
- In running text a symbol with a subscript, a Greek letter or an operator goes between single dollar signs: $h_t$, $\alpha$.
- No Chinese inside $...$ or $$...$$. The Chinese and the English text carry the same equations.
- In the JSON file every backslash is written twice: "\\alpha" for \alpha."""


def instructions(paper_type: str, source: str) -> str:
    kinds = PARTS.get(paper_type, PARTS["method"])
    parts = "\n".join(f'    "{k}": {v}' for k, v in kinds.items())
    data_kinds = ", ".join(f'"{k}" ({v})' for k, v in KINDS.items())
    origins = ", ".join(f'"{k}" ({v})' for k, v in ORIGINS.items())
    backtest = "\n".join(f'    "{k}": {v}' for k, v in BACKTEST.items())
    where = ('a page as "p. 6" (the text marks each page as [p. N])' if source == "pdf"
             else 'the number of the section it is in as the paper numbers it ("§4.1", "§A.2"), or a table\'s label ("Table 3")')
    pdf_note = ("\nThe text comes from a PDF: equations are broken apart and table columns run together. Write an equation only when "
                "you can read it whole; otherwise say in words what it does. Read numbers from the tables with care.\n" if source == "pdf" else "")
    if paper_type == "benchmark":
        results = """  "results": [],
  "scores": [  // a benchmark has no method of its own: every evaluated model's score, one entry per main results table, data set and metric
    {{"table": "the table's label (Table 2)", "dataset": "the data set, subset or task, as the paper names it", "metric": "as the paper names it",
      "better": "higher" or "lower" (which way this metric improves),
      "rows": [{{"model": "the model, human baseline or method as the table names it", "value": "its number, as printed"}}]
      // EVERY row the table reports for this data set and metric, in the table's order, including humans and simple baselines;
      // one number per row as printed (no ranges); a row the table leaves blank or marks "–" is left out
    }}
  ],
"""
    else:
        results = '  "results": [  // the headline numbers: the paper\'s method against the strongest baseline, from the main results table\n    {{"table": "the table\'s label (Table 2)", "dataset": "as the paper names it", "metric": "as the paper names it",\n      "better": "higher" or "lower" (which way this metric improves: "higher" for accuracy or Sharpe, "lower" for MSE or Brier),\n      "ours": "the paper\'s method\'s number, as printed",\n      "baseline": "the strongest baseline: of all the compared methods in that table, the one with the best number on this metric\n                   and data set. A baseline is another method, not the paper\'s own method run with another model or setting.\n                   When methods are the table\'s columns and models or data sets its rows, compare the columns on the row of ours",\n      "baseline_value": "its number, as printed"}}\n  ],\n'
    results = results.replace("{{", "{").replace("}}", "}")
    return f"""You read one AI x finance paper, in full, and write down what it does, the way a quantitative researcher wants
to know before deciding to reproduce or build on it. Be specific and complete: there is no length limit. Every Chinese text
is plain written Chinese a finance student understands at first reading; technical terms keep their English name in
brackets the first time (注意力机制（attention）). The paper is a "{paper_type}" paper.{pdf_note}

Return one JSON object:
{{
  "id": "the paper's id, copied",
  "title": "the paper's title, copied exactly",
  "question_zh": "the problem the paper solves, one or two sentences", "question_en": "the same in English",
  "task": {{
    "input_zh": "what goes in (e.g. 过去 60 个交易日的量价特征和新闻标题)", "input_en": "...",
    "output_zh": "what comes out, and what it is used for (e.g. 沪深 300 成分股下一交易日的收益排序，用来构建多空组合)", "output_en": "...",
    "horizon_zh": "the prediction or decision horizon and how often it is made, \\"\\" if none", "horizon_en": "..."
  }},
  "data": [   // EVERY data set the paper uses or builds, one entry each; the most important part of the answer
    {{
      "name": "its name exactly as the paper writes it (CSI 300, FNSPID, LOBSTER, Compustat, \\"Binance BTCUSDT 1-minute bars\\")",
      "written": "the paper's sentence that describes it, copied word for word",
      "where": {where},
      "kind": one of {data_kinds},
      "provides_zh": "what it contains (日 K 线的开高低收和成交量；10 档报价)", "provides_en": "...",
      "market_zh": "country, exchange or market (中国 A 股, 美国股票, 加密货币); leave it empty when the paper names none (a text corpus, a Q&A set), never write not stated", "market_en": "...",
      "assets_zh": "which assets or entities and how many, as the paper says (沪深 300 成分股，共 300 只)", "assets_en": "...",
      "frequency": one of {", ".join(f'"{f}"' for f in FREQUENCIES)},
      "period": "the time span as the paper writes it (2018-01-01 to 2023-12-31), \\"\\" if not stated",
      "size_zh": "how many observations, documents, questions or rows, \\"\\" if not stated", "size_en": "...",
      "split_zh": "how it is cut into training, validation and test (按时间：2018–2021 训练，2022 验证，2023 测试), \\"\\" if not stated", "split_en": "...",
      "use": a list of {", ".join(f'"{u}"' for u in USES)},
      "origin": one of {origins},
      "public": true when the paper releases it or it is a public data set, false when the paper says it is private or
                proprietary, null when the paper does not say,
      "provider": "the vendor, database or platform the paper says the data come from, as it writes it (Tushare, WRDS, CRSP,
                  Wind, Bloomberg, Yahoo Finance, Kaggle, Hugging Face), or \\"\\" when it does not say",
      "link": "the link the paper gives for it, or \\"\\""
    }}
  ],
  "parts": [  // the paper's content, part by part; kind is one of:
{parts}
    {{"kind": "...", "name_zh": "short title of this part", "name_en": "...", "body_zh": "what it is and how it works", "body_en": "..."}}
  ],
  "baselines": ["every method or benchmark the paper compares against, named as the paper does, including simple rules,
                 equal-weight portfolios and market prices"],
  "metrics": [{{"name": "as the paper writes it (RankIC, Sharpe ratio, MDD)", "how_zh": "how it is computed (with its equation if the paper prints one)", "how_en": "..."}}],
{results}  "ablations": [{{"change_zh": "what is removed or changed", "change_en": "...", "effect_zh": "what happens, with the numbers", "effect_en": "..."}}],
  "setup_zh": "hyper-parameters, hardware, training time and other details needed to reproduce, \\"\\" if not given", "setup_en": "...",
  "contributions": [{{"zh": "one contribution the paper claims, a full sentence", "en": "..."}}],
  "limitations": [{{"zh": "a limitation the paper itself states", "en": "..."}}],
  "code": {{"public": true / false / null (is the authors' own code released?),
           "links": ["links where the authors release their own code"],
           "data_links": ["links where the authors release their own data, benchmark or model weights"],
           "third_party": ["links to code, packages or data by others that the paper uses or compares with"],
           "on_request": true only when the paper says its code is available on request}},
  "llm": null, or when the paper uses a large language model: {{"base_models": ["as named in the paper"], "adaptation": one of {", ".join(f'"{a}"' for a in ADAPTATIONS)}, "eval_sets": ["evaluation data sets, as named"]}},
  "backtest": true when the paper backtests or simulates trading (a strategy, a portfolio, order execution, market making)
              and reports its returns or costs, else false,
  "backtest_notes": only when backtest is true, one entry for each of
{backtest}
    as {{"stated": true, "zh": "what the paper says, with its numbers", "en": "...", "quote": "the paper's sentence, copied", "where": "..."}}
    or {{"stated": false}} when the paper does not say it. Do not judge; record only what is written.
}}

Rules:
- Write only what the paper states. Copy numbers in digits exactly as printed (12.47, not 12.5; 1.2 million, not 1200000).
  Every number is checked against the paper; a table number against the table you name.
- Names (data sets, baselines, metrics, models) are checked against the paper's text: write them as the paper does.
- "written" and "quote" are checked word for word against the paper: copy, do not paraphrase.
- For a method paper describe each module of the model in its own part, and the training objective in one; for other types
  use the kinds listed above. A part about a module says what goes in, what it computes and what comes out.
- Empty lists are [] and empty texts "". Do not write anything the paper does not support.""" + LAYOUT


# --------------------------------------------------------------------------
# Batches
# --------------------------------------------------------------------------

def _store(directory: Path) -> Dict[str, Any]:
    path = directory / "study.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def _rejected(directory: Path) -> Dict[str, Any]:
    path = directory / "rejected.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


UPGRADE = ("Kept before, but the instructions have changed: add \"provider\" to every data entry (\"\" when the paper names "
           "none) and \"better\" to every result, and check that each result's baseline is the strongest compared method in that "
           "table (another method, not the paper's method with another model; when methods are the columns, compare along the row "
           "of ours); also list every compared method or benchmark in baselines.")


def export_batches(meta: Dict[str, Dict[str, Any]], directory: Path, ids: Optional[List[str]] = None, label: str = "a1") -> int:
    store, rejected = _store(directory), _rejected(directory)
    count = 0
    for arxiv_id in ids or sorted(meta):
        paper_type = meta[arxiv_id].get("paper_type") or "method"
        if arxiv_id in store and store[arxiv_id].get("v") == version(paper_type):
            continue
        doc = fulltext.load(directory, arxiv_id)
        if doc is None:
            continue
        count += 1
        name = f"{label}{count:03d}"
        batch = {"instructions": instructions(paper_type, doc["source"]),
                 "papers": [{"id": arxiv_id, "title": meta[arxiv_id]["title"], "paper_type": paper_type, "source": doc["source"],
                             "text_file": str((directory / "text" / f"{arxiv_id}.txt").resolve())}],
                 "answer_file": str((directory / f"answer_{name}.json").resolve())}
        if arxiv_id in rejected:
            batch["papers"][0]["rejected_because"] = rejected[arxiv_id]["reason"]
            batch["papers"][0]["previous_answer"] = rejected[arxiv_id].get("answer")
        elif arxiv_id in store and (directory / store[arxiv_id].get("from", "")).is_file():
            # Kept under an older version: start from that answer and add what the new version asks.
            old = [a for a in _read_answer(directory / store[arxiv_id]["from"]) if isinstance(a, dict) and a.get("id") == arxiv_id]
            if old:
                batch["papers"][0]["rejected_because"] = UPGRADE
                batch["papers"][0]["previous_answer"] = old[0]
        (directory / f"batch_{name}.json").write_text(json.dumps(batch, ensure_ascii=False, indent=1), encoding="utf-8")
    return count


def _read_answer(path: Path) -> List[Dict[str, Any]]:
    from scripts.journals.study import fix_escapes
    raw = path.read_text(encoding="utf-8")
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        data = json.loads(fix_escapes(raw))
    answers = data.get("answers") if isinstance(data, dict) else data
    return answers if isinstance(answers, list) else [answers]


def import_answers(meta: Dict[str, Dict[str, Any]], directory: Path, by: str) -> Dict[str, int]:
    store, rejected = _store(directory), _rejected(directory)
    counts = {"kept": 0, "rejected": 0, "unknown": 0}
    # In the order they were written: a retry comes after the answer it replaces, whatever its name.
    for path in sorted(directory.glob("answer_*.json"), key=lambda p: (p.stat().st_mtime, p.name)):
        try:
            answers = _read_answer(path)
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            print(f"{path.name}: not JSON ({error})", file=sys.stderr)
            continue
        for raw in answers:
            arxiv_id = str((raw or {}).get("id") or "").strip() if isinstance(raw, dict) else ""
            # A breakdown corrected by hand (`edited`) keeps the correction until a new answer replaces it.
            if store.get(arxiv_id, {}).get("edited") and store[arxiv_id].get("from") == path.name:
                rejected.pop(arxiv_id, None)
                counts["kept"] += 1
                continue
            doc = fulltext.load(directory, arxiv_id) if arxiv_id in meta else None
            if doc is None:
                counts["unknown"] += 1
                continue
            try:
                kept = validate(raw, meta[arxiv_id], doc)
            except StudyError as error:
                rejected[arxiv_id] = {"reason": str(error), "answer": raw, "file": path.name}
                counts["rejected"] += 1
                continue
            store[arxiv_id] = {"v": version(kept["type"]), "by": by, "from": path.name, **kept}
            rejected.pop(arxiv_id, None)
            counts["kept"] += 1
    for arxiv_id in [i for i in rejected if i in store and store[i].get("v") == version(store[i].get("type", ""))]:
        rejected.pop(arxiv_id)   # an answer that passed wins over one that did not
    (directory / "study.json").write_text(json.dumps(store, ensure_ascii=False, indent=1), encoding="utf-8")
    (directory / "rejected.json").write_text(json.dumps(rejected, ensure_ascii=False, indent=1), encoding="utf-8")
    return counts


SHEET_HEAD = ["arXiv 编号", "类型", "原文来源", "研究问题", "数据（名称｜供应商｜市场｜频率｜时间段｜规模｜切分｜来源）", "基线", "指标",
              "主要结果", "做了回测", "回测要点", "代码"]


def sheet(directory: Path, out: Path) -> int:
    store = _store(directory)
    with open(out, "w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.writer(fh)
        writer.writerow(SHEET_HEAD)
        for arxiv_id, s in sorted(store.items()):
            data = "\n".join(" ｜ ".join(filter(None, [d["name"], d.get("provider", ""), d.get("market_zh", ""), d.get("frequency", ""), d.get("period", ""),
                                                      d.get("size_zh", ""), d.get("split_zh", ""), ORIGINS.get(d["origin"], "")]))
                             for d in s.get("data", []))
            results = "\n".join(f"{r['table']} {r['dataset']} {r['metric']}：本文 {r['ours']}，{r['baseline']} {r['baseline_value']}" for r in s.get("results", []))
            notes = "\n".join(f"{BACKTEST[k]}：{v['zh'] if v.get('stated') else '未说明'}" for k, v in (s.get("backtest_notes") or {}).items())
            writer.writerow([arxiv_id, s.get("type"), s.get("equations_from"), s.get("question_zh"), data, "、".join(s.get("baselines", [])),
                             "、".join(m["name"] for m in s.get("metrics", [])), results, "是" if s.get("backtest") else "否", notes,
                             " ".join(s.get("code", {}).get("links", []))])
    return len(store)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--export", type=Path, metavar="DIR")
    parser.add_argument("--import", dest="import_", type=Path, metavar="DIR")
    parser.add_argument("--sheet", type=Path, metavar="DIR")
    parser.add_argument("--meta", type=Path)
    parser.add_argument("--ids", type=Path)
    parser.add_argument("--tag", default="a1")
    parser.add_argument("--by", default="claude-haiku")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args(argv)
    meta = json.loads(args.meta.read_text(encoding="utf-8")) if args.meta else {}
    if args.export:
        ids = [l.strip() for l in args.ids.read_text().splitlines() if l.strip()] if args.ids else None
        print(json.dumps({"exported": export_batches(meta, args.export, ids, args.tag)}))
    if args.import_:
        print(json.dumps(import_answers(meta, args.import_, args.by)))
    if args.sheet:
        print(json.dumps({"rows": sheet(args.sheet, args.out or args.sheet / "核对表.csv")}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
