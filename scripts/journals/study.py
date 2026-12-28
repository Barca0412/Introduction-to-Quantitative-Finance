"""What a paper studies, the theory it rests on and the methods it uses, read from its full text.

    python -m scripts.journals.study --export DIR [--ids FILE] [--batch 1] [--tag s1]
    python -m scripts.journals.study --import DIR [--by NAME]

fulltext.py reads which data a paper uses. A scholar deciding whether to read a paper also wants to
know its question and object (which market, which firms or households), the theory it builds on and
the hypotheses it tests, what it says it adds, and how the analysis is done step by step. An abstract
gives a line of each at most; the introduction, the theory section and the empirical sections give
the rest. So for the papers whose text fulltext.py --fetch has put in DIR:
  --export  write, for each paper, its text from the first page to just before the references
            (DIR/study_NNNN.txt) and DIR/batch_<tag>NNN.json (instructions + which papers) for
            another model to answer, e.g. agents in a Claude Code session; answers go to
            DIR/answer_<tag>NNN.json as {"answers": [{"id": …, "title": …, …}]}. A paper whose
            answer was rejected is exported again with the reason;
  --import  check every answer against the paper's text (validate) and keep the good ones in
            items.json as item["study_full"]; what was rejected and why goes to
            DIR/rejected_study.json.
Give --tag a label of its own (s1, s2): fulltext.py keeps its batch and answer files in the same DIR.

DIR, the PDFs and their text are never committed, uploaded or shown (see fulltext.py). Only the
fields of item["study_full"] leave DIR.

What validate() enforces: the answer repeats the paper's title; every number written in Chinese is a
number in the paper, and so is every number of three digits or more written in English; every
theory's name is written in the paper (or its wording is); a hypothesis is the paper's own sentence
(its runs of five letters are looked up in the text, so a page break or a footnote mark inside it
costs little) under a label the paper uses; the question, the object and each contribution are in
the paper's words to a large part. How a theory is used and what a method does here are the model's
own wording and cannot be checked word for word: the page a theory or a hypothesis is first written
on is stored, to check by hand.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from . import collect, fulltext, tag

VERSION = 2             # of what item["study_full"] holds; 2: paragraphs and LaTeX equations in use, model and how
TEXT_MAX_CHARS = 80000  # characters of a paper given to the model; longer ones are cut at the end
LIMITS = {"theories": 8, "hypotheses": 14, "contributions": 6, "methods": 24}
COPIED, GROUNDED = 0.8, 0.6
ENGLISH_GROUNDED = 0.8
# The parts of an empirical paper's analysis, in the order a page shows them.
STEPS = {"estimation": "测算与估计方法", "baseline": "基准模型", "identification": "识别与内生性处理", "robustness": "稳健性检验",
         "mechanism": "机制检验", "heterogeneity": "异质性分析", "further": "进一步分析", "other": "其他"}
REFERENCES = re.compile(r"^\s*参\s*考\s*文\s*献\s*$", re.M)


def needs(item: Dict[str, Any]) -> bool:
    return (item.get("study_full") or {}).get("v") != VERSION


def study_text(pages: List[str]) -> str:
    """What the model reads, with page marks: the paper from its first page to just before the references."""
    text = fulltext._marked(pages)
    end = next((m.start() for m in REFERENCES.finditer(text) if m.start() > 3000), len(text))
    return text[:min(end, TEXT_MAX_CHARS)].strip()


# How use, model and how are laid out. Not an f-string: the LaTeX in it stands as an answer writes it.
LAYOUT = r"""

Layout of use_zh / use_en, model_zh / model_en and how_zh / how_en. They are shown on a web page that typesets LaTeX:
- Short paragraphs with one blank line between them, one thing to a paragraph. model: the setting; the key assumptions;
  what is derived, each in a paragraph of its own. how: what is estimated, with its equation when the paper prints one;
  then the controls, fixed effects, clustering and sample; then, where the paper reports it, the result, in a last
  paragraph that starts with "结果：" ("Result: " in English). An entry of one sentence stays one paragraph.
- An equation the paper prints for this step (the regression specification, a production function, the definition of an
  index, a law of motion, a comparative static it derives) stands in a paragraph of its own, as LaTeX between $$ and $$:
  $$ \mathit{CS}_{i,t+1} = \beta_0 + \beta_1 \mathit{Exposure}_{i,t} + \gamma' \mathit{Controls}_{i,t} + \lambda_{t \times ind} + \mu_i + \varepsilon_{i,t} $$
  Write it as the paper prints it, with the paper's own symbols; a variable name of several letters goes in \mathit{...}.
  The PDF text breaks equations apart: subscripts land on other lines ("α 1Pi,t" is \alpha_1 P_{i,t}) and letters are
  moved or dropped. Put the equation back together with the help of the sentences around it that explain its terms. If
  you cannot tell how an equation reads, say in words what it does: never guess one, and never write an equation the
  paper does not print.
- In running text, a symbol with a subscript, a superscript, a Greek letter or an operator goes between single dollar
  signs: $K_i$, $\theta_i$, $\partial\gamma(\theta_i)/\partial\theta_i > 0$. Plain variable names (Exposure, Size, CS) stay
  plain text. No Chinese inside $...$ or $$...$$.
- The Chinese and the English text carry the same equations.
- In the JSON file every backslash is written twice: "\\beta_1" for \beta_1."""


def instructions() -> str:
    steps = ", ".join(f'"{key}" ({name})' for key, name in STEPS.items())
    return f"""Each paper comes as a text file (in Chinese): the whole paper from its first page to just before the references.
Read all of it, then write down what the paper studies, which theory it rests on and what it adds, and how its analysis is
done, the way a finance or economics scholar wants to know before deciding to read or build on it. Be specific and complete:
there is no length limit. For every paper return one JSON object:
{{
  "id": "the paper's id, copied",
  "title": "the paper's title, copied exactly",
  "question_zh": "the research question, in Chinese, in one or two sentences: what the paper asks and about what (X 是否以及如何影响 Y)",
  "question_en": "the same in English",
  "object_zh": "the object of study, in Chinese: which country and market (中国交易所债券市场, 美国股票市场, 全球外汇市场), which asset class or sector, and which firms, banks, funds, households or regions are studied",
  "object_en": "the same in English",
  "theories": [
    {{"name_zh": "a theory, model or established mechanism the paper builds its argument on, named exactly as the paper writes it (信息不对称理论, 委托代理理论, 信号传递理论, 风险分担, 柯布-道格拉斯生产函数)",
      "name_en": "its name in English (information asymmetry theory)",
      "use_zh": "how the paper uses it, in Chinese: the chain of reasoning from this theory to what the paper expects, in two or three sentences (laid out as said under Layout)",
      "use_en": "the same in English"}}
  ],
  "model_zh": "when the paper builds a theoretical or structural model of its own (a game, an overlapping-generations model, a production function with non-neutral technical change): its setting, the key assumptions and the result it yields, in Chinese, with its equations (laid out as said under Layout); \\"\\" when the paper has no model of its own",
  "model_en": "the same in English, or \\"\\"",
  "hypotheses": [
    {{"label": "the hypothesis's label exactly as the paper writes it (假设1, 假说 H1a, H2)",
      "zh": "the hypothesis, copied from the paper character for character, without the label",
      "en": "its translation into English"}}
  ],
  "contributions_zh": ["what the paper says it adds to the literature (本文的边际贡献 / 可能的贡献), one per entry, in Chinese, each a full sentence that says what is new compared with which earlier work"],
  "contributions_en": ["the same in English, in the same order"],
  "methods": [
    {{"step": "one of {steps}",
      "name_zh": "the method, named as the paper writes it or by its standard name (多期双重差分模型, 空间断点回归, 工具变量法（2SLS）, 倾向得分匹配, 安慰剂检验, 中介效应模型, ACF 生产函数估计法)",
      "name_en": "its name in English (staggered difference-in-differences)",
      "how_zh": "what is done here, in Chinese, specifically: what is regressed on what, which fixed effects, at which level standard errors are clustered, which policy or event gives the treatment, which instrument is used and why it is valid, which sample or variable is swapped, how groups are split; whatever applies (laid out as said under Layout)",
      "how_en": "the same in English"}}
  ]
}}

Rules:
- Use only this paper's text. Never add a theory, a hypothesis, a method, a year or a number from what such papers usually do.
- theories: only what the paper itself names or clearly rests on in its theory or hypothesis section; do not list every paper
  it cites. Names are checked against the paper's text by a program: a theory whose name is not written in the paper gets
  the whole answer rejected. When the paper argues through mechanisms without naming a theory, give the mechanisms as the
  paper names them (风险分担效应, 治理效应).
- hypotheses: every hypothesis the paper states under a label, in order. They are checked against the text: copy them, do
  not rewrite or shorten them; a hypothesis broken across lines or pages is one sentence, and page marks ("{fulltext.PAGE_MARK.format(n=3)}"),
  running heads and footnote marks inside it are left out. A paper that states no labelled hypothesis: [].
- contributions: what the paper claims for itself, usually at the end of the introduction. Keep the paper's own wording as
  far as possible; they are the paper's claims, not your judgement. A paper that does not say: [].
- methods: EVERY method of the analysis, in the paper's order, one entry each: the baseline model, each way of dealing with
  endogeneity (instruments, difference-in-differences, regression discontinuity, matching, Heckman, placebo tests), each
  robustness check, each mechanism test, each heterogeneity split, each further analysis; for a paper that estimates or
  measures something first (a production function, a text-based index, a structural model), that under "estimation".
  Say in how_zh exactly what the paper does, with its own variable names; a bare "稳健性检验" says nothing.
- Copy numbers as written, in digits; do not turn a number written in words into digits. Every number is checked against
  the paper's text.
- Write what the paper states. Do not comment and do not write what it does not state.
- The text comes from a PDF: it contains running heads, footnotes, table fragments and formulas in pieces. Read past them.""" + LAYOUT


# Which version of an overseas paper was read: the published one is often behind a paywall, so what authors and
# institutions make public is read, and the page says which version that is.
KINDS = ("published", "accepted", "working")
ENGLISH = r"""

This paper is written in English. Where the text above speaks of a Chinese paper, this holds instead:
- The text file is the whole paper with its appendices. Read past the reference list: proofs, variable definitions and further
  tables often stand after it.
- *_en fields are in the paper's own words or close to them, and names of theories (name_en), labels and hypotheses (en) are
  copied from the paper: they are checked against its text. *_zh fields are your Chinese rendering: natural, precise Chinese
  as a finance scholar writes it, with the established Chinese terms, not word for word.
- A paper that states no labelled hypothesis or prediction: []. "Prediction 1", "Proposition 2" of a paper that then tests
  them are hypotheses; propositions of a pure theory paper belong in the model.
- Numbers stay in the paper's digits. A number the paper writes in words is written in words in Chinese too (五 for five),
  never as digits. An amount in million or billion may be written in 万 or 亿 ($2.5 billion: 25 亿美元).
  In the texts that may hold LaTeX write an amount in dollars as USD 25,000, in Chinese 25,000 美元: a $ sign there begins a symbol.
- A paper in econometrics or statistics: the estimator or test it proposes, its assumptions and its main theorems go in the
  model; the estimation steps, the simulation design and results and the empirical application are methods.

Add two things to the answer object:
  "version": {"kind": "published" (the journal's own typeset article), "accepted" (says it is accepted or forthcoming) or
              "working" (any other manuscript), "dated": "the date or the number and date the file prints on its first pages,
              copied (October 2, 2024; NBER Working Paper 31234, May 2023); "" when it prints none"},
  "differs_zh": "where the abstract in the batch file (journal_abstract, as published) says something else than this version:
              another sample or period, other data, other estimates or another conclusion, in Chinese, one or two sentences;
              "" when they agree or no abstract is given", "differs_en": "the same in English"
When this file is plainly another study than the published one (another question, other main data, its main finding changed),
or not the paper with this title and these authors, do not describe it: give only {"id": …, "title": …, "unusable": "why, in one sentence"}."""

GRAM = 5


def copied_share(text: str, paper: fulltext._Paper) -> float:
    """How much of a sentence is in the paper, 0 to 1: the share of its runs of five letters that the
    paper has. A page break inside the sentence (a page number, a running head, two lines set in the
    wrong order by the PDF) costs a few runs; a rewritten sentence costs most of them."""
    letters = fulltext._letters(text)
    runs = [letters[i:i + GRAM] for i in range(len(letters) - GRAM + 1)]
    return sum(run in paper.letters for run in runs) / len(runs) if runs else 0.0


def first_page(text: str, paper: fulltext._Paper, part: int = 0) -> Optional[int]:
    """The first page something is written on. (fulltext's page() starts at the research design, where
    variables are defined; a theory and a hypothesis are stated before it.)"""
    wanted = fulltext._letters(text)[:part or None]
    return next((n for n, letters in enumerate(paper.page_letters, 1) if wanted and wanted in letters), None)


HAN = "\u4e00-\u9fff"
WIDE = {",": "，", ";": "；", ":": "：", "?": "？", "!": "！"}


MATH = re.compile(r"\$\$.+?\$\$|\$[^$\n]+?\$", re.S)     # an equation on its own, or a symbol in a sentence
RICH_MAX = 6000
# "$2.5 billion", "$25,000 per loan": a $ that is a dollar sign, where these texts keep $ for symbols.
AMOUNT = re.compile(r"(?<![\$\w}])(?:US)?\$(\d[\d,]*(?:\.\d+)?(?=\s?(?:thousand|million|billion|trillion|bn|万|亿)|\s+(?:per|in|and|or|to|for|of|at|on|a|an|is|was)\b))")
# LaTeX commands that begin with "n": in a JSON file "\nu" written with one backslash is a line break and a "u".
N_COMMANDS = {"nu", "nabla", "neq", "ne", "ni", "not", "notin", "neg", "nmid", "nleq", "ngeq", "nolimits", "nonumber"}


def fix_escapes(raw: str) -> str:
    """An answer file whose LaTeX was written with single backslashes (to JSON "\beta" is a backspace and
    "eta", and "\alpha" does not parse): the backslashes doubled. A file written correctly comes back unchanged."""
    def fixed(match: "re.Match[str]") -> str:
        c, rest = match.group(1), raw[match.end():]
        word = c + re.match(r"[A-Za-z]*", rest).group(0)
        if c in '"\\/' or (c == "u" and re.match(r"[0-9a-fA-F]{4}", rest)):
            return match.group(0)
        if c == "n":
            begins = word in ("ni", "ne") and raw[:match.start()].endswith("\\n")  # a new paragraph that begins with the symbol i or e
            return "\\\\n" if word in N_COMMANDS and not begins else match.group(0)
        if c in "bfrt" and len(word) < 2:
            return match.group(0)
        return "\\\\" + c
    return re.sub(r"\\(.)", fixed, raw, flags=re.S)


def chinese_marks(text: str) -> str:
    """The PDF's text has Western commas and brackets inside Chinese sentences ("越大,其"): write them
    as the journal prints them. A mark between numbers or symbols ("1.23,t 值", "Size(Lev)") stays,
    and so does everything inside an equation."""
    def marks(part: str) -> str:
        part = re.sub(rf"\(([^()$]*[{HAN}][^()$]*)\)", r"（\1）", part)
        return re.sub(rf"(?<=[{HAN}）”])[ \t]*([,;:?!])[ \t]*|[ \t]*([,;:?!])[ \t]*(?=[{HAN}（“])", lambda m: WIDE[m.group(1) or m.group(2)], part)
    out, at = [], 0
    for match in MATH.finditer(text):
        out += [marks(text[at:match.start()]), match.group(0)]
        at = match.end()
    return "".join(out + [marks(text[at:])])


def _rich(raw: Dict[str, Any], key: str, where: str, paper: fulltext._Paper, required: bool = False) -> Tuple[str, str]:
    """A text that may have paragraphs and LaTeX equations (use, model, how), in Chinese and in English."""
    def laid_out(text: str) -> str:
        lines = [line.strip() for line in text.replace("\r", "").split("\n")]
        return re.sub(r"\n{2,}", "\n\n", "\n".join(lines)).strip()
    zh, en = (AMOUNT.sub(r"USD \1", laid_out(tag._text(raw, f"{key}_{lang}"))) for lang in ("zh", "en"))
    if bool(zh) != bool(en):
        raise tag.TagError(f"{where}{key}_zh and {key}_en: give both or neither")
    if required and not zh:
        raise tag.TagError(f"{where}{key}_zh is empty")
    if len(zh) > RICH_MAX or len(en) > RICH_MAX * 2:
        raise tag.TagError(f"{where}{key} is too long")
    for name, text in ((f"{key}_zh", zh), (f"{key}_en", en)):
        if "$" in MATH.sub("", text):
            raise tag.TagError(f"{where}{name}: a $ without its partner: an equation stands between $$ and $$, a symbol between $ and $")
        for match in MATH.finditer(text):
            body = match.group(0).strip("$").strip()
            if re.match(r"\d", body) and re.search(r"[A-Za-z]{3,}\s+[A-Za-z]{2,}", re.sub(r"\\[A-Za-z]+(\{[^{}]*\})?", "", body)):
                raise tag.TagError(f"{where}{name}: write an amount in dollars as USD 25,000, a $ begins a symbol: ${body[:40]}")
            if not body or body.count("{") != body.count("}") or re.search(rf"[{HAN}]", body) or re.search(r"[\x00-\x08\x0b-\x1f]", body):
                raise tag.TagError(f"{where}{name}: not a LaTeX equation: {body[:40]}")
    if zh.count("$$") != en.count("$$"):
        raise tag.TagError(f"{where}{key}: the Chinese and the English text must carry the same equations")
    # In an equation a single digit is an index (the 0 of a constant, the 1 of a lag), not a figure of the paper.
    written = fulltext._numbers(MATH.sub(" ", zh)) + [n for m in MATH.findall(zh) for n in fulltext._numbers(m) if len(n) >= 2]
    missing = [n for n in written if n not in paper.numbers] + [n for n in fulltext._numbers(en) if len(n) >= 3 and n not in paper.numbers]
    # The PDF text runs a power into its base: 0.097^2 comes out as 0.0972.
    powers = {base: base + power for base, power in re.findall(r"(\d+)\}?\^\{?([23])(?!\d)", zh)}
    missing = [n for n in missing if powers.get(n) not in paper.numbers]
    if missing:
        raise tag.TagError(f"{where}{key}: numbers not written in the paper: {', '.join(dict.fromkeys(missing))}")
    return zh, en


def _marks(value: Any, key: str = "") -> Any:
    """chinese_marks on every Chinese text of an answer."""
    if isinstance(value, dict):
        return {k: _marks(v, k) for k, v in value.items()}
    if isinstance(value, list):
        return [_marks(v, key) for v in value]
    return chinese_marks(value) if isinstance(value, str) and (key == "zh" or key.endswith("_zh")) else value


def grounded(text: str, paper: fulltext._Paper) -> bool:
    """A sentence of the model's that is largely in the paper's words: most of its pairs of characters are the paper's
    (of an English paper, most of its words)."""
    if paper.english:
        return paper.share(text) >= ENGLISH_GROUNDED
    pairs = fulltext._bigrams(text)
    return len(pairs) >= 3 and sum(pair in paper.pairs for pair in pairs) >= GROUNDED * len(pairs)


def _entries(raw: Dict[str, Any], key: str) -> List[Any]:
    value = raw.get(key) or []
    if not isinstance(value, list) or len(value) > LIMITS.get(key.split("_")[0], 30):
        raise tag.TagError(f"{key} must be a list of at most {LIMITS.get(key.split('_')[0], 30)}")
    return value


def _version(raw: Dict[str, Any], item: Dict[str, Any], paper: fulltext._Paper) -> Dict[str, Any]:
    """Which version of an overseas paper was read, and where the published abstract says something else. The abstract is
    the stored one, or, where the journal's data has none, the one the answer brings along as "published_abstract"; that
    text is compared with, not stored. Without either, the version is marked as not compared."""
    published = " ".join(filter(None, (item.get("abstract"), item.get("abstract_zh"), tag._text(raw, "published_abstract"))))
    version = raw.get("version") if isinstance(raw.get("version"), dict) else {}
    kind, dated = str(version.get("kind") or "").strip().lower(), tag._text(version, "dated")
    if kind not in KINDS:
        raise tag.TagError(f"version: kind must be one of {', '.join(KINDS)} (got {kind or 'nothing'})")
    if dated and (len(dated) > 80 or not paper.has(dated)):
        raise tag.TagError(f"version: dated is not copied from the paper: {dated}")
    zh, en = tag._text(raw, "differs_zh"), tag._text(raw, "differs_en")
    if bool(zh) != bool(en):
        raise tag.TagError("differs_zh and differs_en: give both or neither")
    known = paper.numbers | set(fulltext._numbers(published))
    missing = [n for n in fulltext._numbers(zh) if n not in known]
    if missing:
        raise tag.TagError(f"differs: numbers neither in the paper nor in the abstract: {', '.join(missing)}")
    alone = {"uncompared": True} if kind != "published" and not published else {}
    return {"version": {"kind": kind, **({"dated": dated} if dated else {}), **alone}, **({"differs_zh": zh, "differs_en": en} if zh else {})}


def validate(raw: Any, item: Dict[str, Any], pages: List[str]) -> Dict[str, Any]:
    """What to store as item["study_full"] (without "v", "from", "by"), or tag.TagError."""
    if not isinstance(raw, dict):
        raise tag.TagError("the answer is not a JSON object")
    if not tag.same_title(raw.get("title"), item["title"]):
        raise tag.TagError("title does not match the paper with this id")
    if raw.get("unusable"):
        raise tag.TagError(f"unusable: {tag._text(raw, 'unusable')}")
    english = tag.language(item) == "en"
    said = "en" if english else "zh"   # the language of the paper: names and sentences in it are looked up in the text
    paper = fulltext._Paper(pages, english)
    out: Dict[str, Any] = {}
    if english:
        out.update(_version(raw, item, paper))
    for key in ("question", "object"):
        zh, en = fulltext._pair(raw, key, "", paper, required=True)
        if not grounded(en if english else zh, paper):
            raise tag.TagError(f"{key}_{said} is not in the paper's words: say it with the paper's own terms")
        out[f"{key}_zh"], out[f"{key}_en"] = zh, en
    zh, en = _rich(raw, "model", "", paper)
    if zh:
        out["model_zh"], out["model_en"] = zh, en

    theories = []
    for entry in _entries(raw, "theories"):
        if not isinstance(entry, dict):
            raise tag.TagError("theories must be objects")
        name, name_en = tag._text(entry, "name_zh"), tag._text(entry, "name_en")
        if not name or not name_en or len(name) > fulltext.NAME_MAX:
            raise tag.TagError("theories: every entry needs name_zh and name_en")
        written = name_en if english else name
        if not paper.has(written) and not paper.near(written):
            raise tag.TagError(f"theories: name not written in the paper: {written}")
        use_zh, use_en = _rich(entry, "use", f"theories ({name}): ", paper, required=True)
        page = first_page(written, paper)
        theories.append({"name_zh": name, "name_en": name_en, "use_zh": use_zh, "use_en": use_en,
                         **({} if paper.has(written) else {"named": "model"}), **({"page": page} if page else {})})
    if theories:
        out["theories"] = theories

    hypotheses = []
    for entry in _entries(raw, "hypotheses"):
        if not isinstance(entry, dict):
            raise tag.TagError("hypotheses must be objects")
        label = tag._text(entry, "label")
        zh, en = tag._text(entry, "zh"), tag._text(entry, "en")
        if not label or not zh or not en or len(label) > 20:
            raise tag.TagError("hypotheses: every entry needs label, zh and en")
        if not paper.has(label):
            raise tag.TagError(f"hypotheses: label not written in the paper: {label}")
        copied = en if english else zh
        share = copied_share(copied, paper)
        if share < COPIED:
            raise tag.TagError(f"hypotheses ({label}): not copied from the paper (only {share:.0%} of it is in the text): copy it character for character")
        missing = [n for n in fulltext._numbers(zh) if n not in paper.numbers]
        if missing:
            raise tag.TagError(f"hypotheses ({label}): numbers not written in the paper: {', '.join(missing)}")
        page = first_page(copied, paper) or first_page(copied, paper, fulltext.QUOTE_MIN * (3 if english else 1))
        hypotheses.append({"label": label, "zh": zh, "en": en, **({"page": page} if page else {})})
    if hypotheses:
        out["hypotheses"] = hypotheses

    said_zh, said_en = _entries(raw, "contributions_zh"), _entries(raw, "contributions_en")
    if len(said_zh) != len(said_en):
        raise tag.TagError("contributions_zh and contributions_en: the same entries in both")
    claims = [fulltext._pair({"c_zh": zh, "c_en": en}, "c", "contributions: ", paper, required=True) for zh, en in zip(said_zh, said_en)]
    for zh, en in claims:
        if not grounded(en if english else zh, paper):
            raise tag.TagError(f"contributions: not in the paper's words: {(en if english else zh)[:30]}…")
    if claims:
        out["contributions_zh"], out["contributions_en"] = [c[0] for c in claims], [c[1] for c in claims]

    methods = []
    for entry in _entries(raw, "methods"):
        if not isinstance(entry, dict):
            raise tag.TagError("methods must be objects")
        step = str(entry.get("step") or "").strip().lower()
        if step not in STEPS:
            raise tag.TagError(f"methods: step must be one of {', '.join(STEPS)} (got {step or 'nothing'})")
        name, name_en = tag._text(entry, "name_zh"), tag._text(entry, "name_en")
        if not name or not name_en or len(name) > fulltext.NAME_MAX:
            raise tag.TagError("methods: every entry needs name_zh and name_en")
        how_zh, how_en = _rich(entry, "how", f"methods ({name}): ", paper, required=True)
        methods.append({"step": step, "name_zh": name, "name_en": name_en, "how_zh": how_zh, "how_en": how_en})
    if not methods:
        raise tag.TagError("methods is empty: every paper has at least one")
    out["methods"] = methods
    return _marks(out)


def export_batches(items: List[Dict[str, Any]], texts: Dict[str, List[str]], directory: Path, size: int = 1, label: str = "s1") -> int:
    """DIR/study_<n>.txt (what to read) and DIR/batch_<label>_NNN.json (instructions and which papers)."""
    index = json.loads((directory / "index.json").read_text(encoding="utf-8"))
    before = _rejected(directory)
    n = 0
    for start in range(0, len(items), size):
        n += 1
        papers = []
        for it in items[start:start + size]:
            english = tag.language(it) == "en"
            name = f"{'full' if english else 'study'}_{Path(index[it['id']]).stem}.txt"  # an English paper: the same whole text for both
            (directory / name).write_text((fulltext._marked(texts[it["id"]]).strip() if english else study_text(texts[it["id"]])) + "\n", encoding="utf-8")
            paper = {"id": it["id"], "title": it["title"], "text_file": str(directory / name)}
            if english:
                paper.update({"authors": it.get("authors") or [], "journal_abstract": it.get("abstract") or ""})
            if it["id"] in before:
                paper["rejected_before"] = f"Your earlier answer for this paper was rejected: {before[it['id']]}. Answer again in full, with this fixed."
            earlier = it.get("study_full") or {}
            if earlier.get("methods"):
                paper["previous"] = {k: v for k, v in earlier.items() if k not in ("v", "from", "by")}
                paper["previous_note"] = ("The answer accepted earlier for this paper. Keep what it says (the same theories, hypotheses, "
                                          "contributions and methods, the same facts and numbers; correct what you find wrong against the paper) "
                                          "and write it again in full to the instructions as they are now. Leave out its page and named keys.")
            papers.append(paper)
        (directory / "study_instructions.md").write_text(instructions() + (ENGLISH if any(tag.language(it) == "en" for it in items) else "") + "\n", encoding="utf-8")
        (directory / f"batch_{label}_{n:03d}.json").write_text(json.dumps(
            {"instructions_file": str(directory / "study_instructions.md"), "answer_file": str(directory / f"answer_{label}_{n:03d}.json"),
             "answer_format": '{"answers": [one object per paper, in the order given]}', "papers": papers},
            ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return n


def _rejected(directory: Path) -> Dict[str, str]:
    path = directory / "rejected_study.json"
    listed = json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
    return {r["id"]: r["why"] for r in listed if r.get("id")}


def import_answers(store: Dict[str, Any], texts: Dict[str, List[str]], directory: Path, by: str, label: str = "s") -> Dict[str, int]:
    """Answer files whose label starts with `label` are read in name order, so a later round's answer replaces an earlier one's."""
    by_id = {it["id"]: it for it in store["items"]}
    got, rejected, kept = {"kept": 0, "rejected": 0, "unknown": 0}, {}, set()
    for path in sorted(directory.glob(f"answer_{label}*.json")):
        try:
            answers = json.loads(fix_escapes(path.read_text(encoding="utf-8"))).get("answers") or []
        except (ValueError, AttributeError):
            rejected[path.name] = {"file": path.name, "why": "not a JSON object with answers"}
            continue
        for raw in answers:
            item = by_id.get(str((raw or {}).get("id", ""))) if isinstance(raw, dict) else None
            if item is None or item["id"] not in texts:
                got["unknown"] += 1
                continue
            try:
                data = validate(raw, item, texts[item["id"]])
            except tag.TagError as exc:
                if item["id"] not in kept:
                    rejected[item["id"]] = {"file": path.name, "id": item["id"], "title": item["title"], "why": str(exc)}
                continue
            item["study_full"] = {"v": VERSION, **data, "from": "open-pdf" if tag.language(item) == "en" else "journal-pdf", "by": by}
            kept.add(item["id"])
            rejected.pop(item["id"], None)
    got["kept"], got["rejected"] = len(kept), len(rejected)
    (directory / "rejected_study.json").write_text(json.dumps(list(rejected.values()), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return got


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--export", metavar="DIR")
    parser.add_argument("--import", dest="import_dir", metavar="DIR")
    parser.add_argument("--only", default="", help="journal ids, comma separated")
    parser.add_argument("--ids", metavar="FILE", help="a JSON list of paper ids: only these papers")
    parser.add_argument("--batch", type=int, default=1)
    parser.add_argument("--tag", default="s1", help="a label for this round's batch and answer files; it starts with s")
    parser.add_argument("--all", action="store_true", help="export also the papers already read")
    parser.add_argument("--by", default="claude-sonnet (agent)")
    args = parser.parse_args(argv)
    store = collect.load_store()
    chosen = [it for it in store["items"] if it.get("keep") is True]
    if args.only:
        chosen = [it for it in chosen if it["src"] in set(args.only.split(","))]
    if args.ids:
        order = {pid: n for n, pid in enumerate(json.loads(Path(args.ids).read_text(encoding="utf-8")))}
        chosen = sorted((it for it in chosen if it["id"] in order), key=lambda it: order[it["id"]])
    if args.export:
        if not args.tag.startswith("s"):
            parser.error("--tag must start with s (fulltext.py keeps its own files in the same folder)")
        texts = fulltext.load_texts(Path(args.export))
        todo = [it for it in chosen if (args.all or needs(it)) and it["id"] in texts]
        print(f"{len(todo)} papers in {export_batches(todo, texts, Path(args.export), args.batch, args.tag)} batches -> {args.export}")
    elif args.import_dir:
        got = import_answers(store, fulltext.load_texts(Path(args.import_dir)), Path(args.import_dir), args.by)
        collect.save_store(store)
        print(f"kept {got['kept']}, rejected {got['rejected']}, unknown ids {got['unknown']}")
    else:
        parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
