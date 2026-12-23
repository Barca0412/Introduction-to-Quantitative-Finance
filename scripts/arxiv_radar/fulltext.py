"""The full text of the radar's arXiv papers, for study.py to read.

    python -m scripts.arxiv_radar.fulltext --fetch DIR --ids FILE [--pdf-dir DIR2] [--delay 15]
    python -m scripts.arxiv_radar.fulltext --parse DIR

The radar reads an abstract only. Which data a paper uses, how its model is built, which baselines and
metrics it reports and by how much it wins are in the body and its tables, so for the papers in FILE
(one arXiv id a line):

  --fetch   downloads each paper's HTML version (arxiv.org/html/<id>, made by arXiv from the LaTeX)
            to DIR/html/<id>.html.gz (gzipped: an HTML page is about 0.5 MB, 1,600 of them would not fit);
            a paper that has none is downloaded as a PDF to DIR/pdf/<id>.pdf, or linked there when
            --pdf-dir already holds <id>.pdf. arxiv.org's robots.txt allows /html and /pdf and
            asks for 15 seconds between requests; /e-print and /src (the LaTeX) are not allowed and are
            never asked for. What happened to each paper goes to DIR/fetch_log.jsonl.
  --parse   turns every downloaded paper into DIR/text/<id>.txt (what the model reads) and
            DIR/parsed/<id>.json (its sections, display equations with their LaTeX, tables cell by
            cell, every inline formula), which study.py checks answers against.

From the HTML version an equation is the author's own LaTeX and a table is a table, so a number taken
from a table and an equation copied into an answer can be checked exactly. A PDF gives text only:
equations come out in pieces and table columns run together, so study.py checks fewer things for it.

DIR (downloads, text) is outside the repository and the website: it is never committed, uploaded or
shown. Only what study.py keeps from the answers is published.
"""

from __future__ import annotations

import argparse
import gzip
import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

USER_AGENT = "FinPaperRadar-conferences/0.1 (+https://quant.hfthnu.com)"
DELAY = 15.0                 # seconds between requests to arxiv.org (its robots.txt Crawl-delay)
ARXIV_ID = re.compile(r"^\d{4}\.\d{4,5}$")
TEXT_MAX = 200000             # characters of a paper given to the model; the rest of a long appendix is cut


# --------------------------------------------------------------------------
# Download
# --------------------------------------------------------------------------

def _get(url: str, timeout: int = 90) -> tuple:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, response.geturl(), response.read()
    except urllib.error.HTTPError as error:
        return error.code, url, b""


def is_latexml(body: bytes) -> bool:
    """arXiv answers 200 with a notice page for some papers it could not convert."""
    return b"ltx_document" in body[:200000] and b"ltx_title" in body


def fetch(ids: Iterable[str], directory: Path, pdf_dir: Optional[Path] = None, delay: float = DELAY,
          get=_get, sleep=time.sleep) -> Dict[str, int]:
    (directory / "html").mkdir(parents=True, exist_ok=True)
    (directory / "pdf").mkdir(parents=True, exist_ok=True)
    log = directory / "fetch_log.jsonl"
    counts = {"html": 0, "pdf": 0, "local_pdf": 0, "have": 0, "failed": 0}
    first = True

    def polite_get(url: str) -> tuple:
        nonlocal first
        if not first:
            sleep(delay)
        first = False
        return get(url)

    for arxiv_id in ids:
        if not ARXIV_ID.match(arxiv_id):
            continue
        html, pdf = directory / "html" / f"{arxiv_id}.html.gz", directory / "pdf" / f"{arxiv_id}.pdf"
        if html.exists() or html.with_suffix("").exists() or pdf.exists() or pdf.is_symlink():
            counts["have"] += 1
            continue
        status, url, body = polite_get(f"https://arxiv.org/html/{arxiv_id}")
        entry = {"id": arxiv_id, "html_status": status, "at": time.strftime("%Y-%m-%dT%H:%M:%S")}
        if status == 200 and is_latexml(body):
            html.write_bytes(gzip.compress(body))
            entry.update(source="html", url=url)
            counts["html"] += 1
        elif pdf_dir and (pdf_dir / f"{arxiv_id}.pdf").exists():
            pdf.symlink_to((pdf_dir / f"{arxiv_id}.pdf").resolve())
            entry.update(source="local_pdf")
            counts["local_pdf"] += 1
        else:
            status, url, body = polite_get(f"https://arxiv.org/pdf/{arxiv_id}")
            entry["pdf_status"] = status
            if status == 200 and body[:5] == b"%PDF-":
                pdf.write_bytes(body)
                entry.update(source="pdf", url=url)
                counts["pdf"] += 1
            else:
                entry.update(source=None)
                counts["failed"] += 1
        with open(log, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
    return counts


# --------------------------------------------------------------------------
# HTML (LaTeXML) -> sections, equations, tables, text
# --------------------------------------------------------------------------

def _space(text: str) -> str:
    return re.sub(r"[ \t\r\f\v ]+", " ", text).strip()


def _tex(math) -> str:
    annotation = math.find("annotation", attrs={"encoding": "application/x-tex"})
    tex = annotation.get_text() if annotation else (math.get("alttext") or "")
    return tex.strip().rstrip(".,").strip()


def _inline(node, inline_math: List[str]) -> str:
    """The text of a paragraph or a cell, with each formula as $LaTeX$."""
    from bs4 import NavigableString
    out: List[str] = []
    for part in node.descendants:
        if isinstance(part, NavigableString):
            if any(p.name in ("math", "annotation") for p in part.parents if p is not node):
                continue
            out.append(str(part))
        elif part.name == "math":
            tex = _tex(part)
            if tex:
                inline_math.append(tex)
                out.append(f" ${tex}$ ")
        elif part.name == "br":
            out.append(" ")
    return _space("".join(out))


def _table(figure, inline_math: List[str]) -> Dict[str, Any]:
    caption = figure.find("figcaption")
    tag = caption.find(class_="ltx_tag") if caption else None
    label = _space(tag.get_text(" ")).rstrip(".: ") if tag else ""
    if tag:
        tag.extract()
    rows = []
    # A table is <tr>/<td>, or (inside a resized box) <span class="ltx_tr">/<span class="ltx_td">.
    for row in figure.select("tr, .ltx_tr"):
        cells = [_inline(cell, inline_math) for cell in row.find_all(
            lambda tag: tag.name in ("td", "th") or bool({"ltx_td", "ltx_th"} & set(tag.get("class") or [])), recursive=False)]
        if any(cells):
            rows.append(cells)
    return {"id": figure.get("id", ""), "label": label, "caption": _inline(caption, inline_math) if caption else "", "rows": rows}


def _equation(table) -> Dict[str, Any]:
    tags = [_space(t.get_text(" ")) for t in table.select(".ltx_tag_equation")]
    maths = [_tex(m) for m in table.find_all("math")]
    return {"id": table.get("id", ""), "label": " ".join(t for t in tags if t), "tex": " \\\\ ".join(m for m in maths if m)}


def _raw(soup, text: str):
    """A paragraph that stands for an equation, a table or a figure and is written out as it is."""
    node = soup.new_tag("p", attrs={"data-raw": "1"})
    node.string = text
    return node


def parse_html(html: str) -> Dict[str, Any]:
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(html, "lxml")
    for junk in soup.select("section.ltx_bibliography, nav, header.desktop_header, footer, .ltx_page_footer, .ltx_TOC, script, style"):
        junk.decompose()
    inline_math: List[str] = []
    equations, tables = [], []
    for table in soup.select("table.ltx_equation, table.ltx_equationgroup"):
        if table.find_parent("table", class_=re.compile("ltx_equation")):
            continue
        equation = _equation(table)
        if equation["tex"]:
            equations.append(equation)
        table.replace_with(_raw(soup, f"$${equation['tex']}$$ {equation['label']}".strip()))
    for figure in soup.select("figure.ltx_table"):
        table = _table(figure, inline_math)
        tables.append(table)
        lines = [f"[{table['label'] or 'Table'}] {table['caption']}"] + [" | ".join(row) for row in table["rows"]]
        figure.replace_with(_raw(soup, "\n".join(lines)))
    for figure in soup.select("figure.ltx_figure"):
        caption = figure.find("figcaption")
        figure.replace_with(_raw(soup, f"[Figure] {_inline(caption, inline_math)}" if caption else ""))

    title_node = soup.select_one("h1.ltx_title_document")
    title = _inline(title_node, []) if title_node else ""
    blocks: List[str] = []
    sections: List[Dict[str, str]] = []
    abstract = soup.select_one("div.ltx_abstract")
    if abstract:
        heading = abstract.find(class_="ltx_title")
        if heading:
            heading.extract()
        text = _inline(abstract, inline_math)
        blocks.append(f"== Abstract ==\n{text}")
        sections.append({"mark": "Abstract", "title": "Abstract"})
    body = soup.select_one("article.ltx_document") or soup
    for node in body.find_all(["h2", "h3", "h4", "h5", "p", "li"]):
        classes = node.get("class") or []
        if node.name.startswith("h") and "ltx_title" in classes:
            if "ltx_title_abstract" in classes:
                continue
            tag = node.find(class_="ltx_tag")
            mark = _space(tag.get_text(" ")).rstrip(". ") if tag else ""
            name = _space(node.get_text(" "))
            if not tag:
                # Some papers print the number in the title itself: "3.1  Kalshi's mention markets", "A.2 Proofs".
                lead = re.match(r"((?:\d+|[A-Z](?=\.\d))(?:\.\d+)*)\.?\s+\S", name)
                mark = lead.group(1) if lead else ""
            if mark and name.startswith(mark):
                name = name[len(mark):].lstrip(". ")
            mark = mark.replace("Appendix ", "")
            sections.append({"mark": mark or name, "title": name})
            blocks.append(f"\n== §{mark} {name} ==" if mark else f"\n== {name} ==")
        elif node.name == "p" and node.has_attr("data-raw"):
            if node.get_text().strip():
                blocks.append(node.get_text().strip())
        elif node.name == "p" and node.find_parent("div", class_="ltx_abstract") is None and not node.find_parent("p"):
            inline = _inline(node, inline_math)
            if inline:
                blocks.append(inline)
        elif node.name == "li" and not node.find("p"):
            text = _inline(node, inline_math)
            if text:
                blocks.append("• " + text)
    text = "\n\n".join(blocks)
    return {"source": "html", "title": title, "sections": sections, "equations": equations, "tables": tables,
            "inline_math": sorted(set(inline_math)), "text": re.sub(r"\n{3,}", "\n\n", text).strip()}


# --------------------------------------------------------------------------
# PDF -> pages
# --------------------------------------------------------------------------

PAGE_MARK = "[p. {n}]"
REFERENCES = re.compile(r"^\s*(?:\d+\.?\s*)?(?:References|REFERENCES|Bibliography)\s*$", re.M)


def parse_pdf(path: Path) -> Dict[str, Any]:
    raw = subprocess.run(["pdftotext", "-enc", "UTF-8", str(path), "-"], capture_output=True, check=True).stdout.decode("utf-8", "replace")
    pages = [re.sub(r"[ \t]+", " ", p).strip() for p in raw.split("\f")]
    pages = [p for p in pages if p] or [""]
    marked = "\n\n".join(f"{PAGE_MARK.format(n=n)}\n{p}" for n, p in enumerate(pages, 1))
    # The references: dropped, but an appendix after them is kept.
    match = next((m for m in REFERENCES.finditer(marked) if m.start() > 5000), None)
    if match:
        tail = re.search(r"^\s*(?:[A-H]\s+|Appendix\b|APPENDIX\b|Supplementary\b)", marked[match.end():], re.M)
        marked = marked[:match.start()] + ("\n\n" + marked[match.end() + tail.start():] if tail and "Appendix" in marked[match.end():][tail.start():tail.start() + 40] else "")
    return {"source": "pdf", "title": "", "pages": len(pages), "sections": [], "equations": [], "tables": [],
            "inline_math": [], "text": marked.strip()}


# --------------------------------------------------------------------------
# Both
# --------------------------------------------------------------------------

def parse_all(directory: Path, only: Optional[set] = None, skip_done: bool = False) -> Dict[str, int]:
    (directory / "text").mkdir(exist_ok=True)
    (directory / "parsed").mkdir(exist_ok=True)
    counts = {"html": 0, "pdf": 0, "failed": 0}
    htmls = sorted((directory / "html").glob("*.html")) + sorted((directory / "html").glob("*.html.gz"))
    for path in htmls + sorted((directory / "pdf").glob("*.pdf")):
        arxiv_id = path.name.split(".html")[0].removesuffix(".pdf")
        if only is not None and arxiv_id not in only:
            continue
        if skip_done and (directory / "parsed" / f"{arxiv_id}.json").exists():
            continue
        try:
            if path.suffix == ".gz":
                doc = parse_html(gzip.decompress(path.read_bytes()).decode("utf-8", errors="replace"))
            elif path.suffix == ".html":
                doc = parse_html(path.read_text(encoding="utf-8", errors="replace"))
            else:
                doc = parse_pdf(path)
        except Exception as error:  # a broken download: reported, the others go on
            print(f"{arxiv_id}: {error}", file=sys.stderr)
            counts["failed"] += 1
            continue
        if path.suffix == ".pdf" and any((directory / "html" / f"{arxiv_id}{x}").exists() for x in (".html", ".html.gz")):
            continue
        counts[doc["source"]] += 1
        text = doc.pop("text")
        (directory / "text" / f"{arxiv_id}.txt").write_text(text[:TEXT_MAX], encoding="utf-8")
        doc["chars"], doc["cut"] = len(text), len(text) > TEXT_MAX
        (directory / "parsed" / f"{arxiv_id}.json").write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    return counts


def load(directory: Path, arxiv_id: str) -> Optional[Dict[str, Any]]:
    """A parsed paper with its text, or None when it has not been downloaded and parsed."""
    parsed, text = directory / "parsed" / f"{arxiv_id}.json", directory / "text" / f"{arxiv_id}.txt"
    if not (parsed.exists() and text.exists()):
        return None
    doc = json.loads(parsed.read_text(encoding="utf-8"))
    doc["text"] = text.read_text(encoding="utf-8")
    return doc


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--fetch", type=Path, metavar="DIR")
    parser.add_argument("--parse", type=Path, metavar="DIR")
    parser.add_argument("--ids", type=Path, help="file with one arXiv id a line")
    parser.add_argument("--pdf-dir", type=Path, help="a folder that already holds <id>.pdf for some papers")
    parser.add_argument("--delay", type=float, default=DELAY)
    parser.add_argument("--new", action="store_true", help="with --parse: only papers not parsed yet")
    args = parser.parse_args(argv)
    if args.fetch:
        if not args.ids:
            parser.error("--fetch needs --ids")
        ids = [line.strip() for line in args.ids.read_text().splitlines() if line.strip()]
        print(json.dumps(fetch(ids, args.fetch, args.pdf_dir, max(args.delay, DELAY))))
    if args.parse:
        print(json.dumps(parse_all(args.parse, skip_done=args.new)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
