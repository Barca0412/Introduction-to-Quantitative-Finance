#!/usr/bin/env python3
"""What a reader without a sign-in may read of the reproduction code, written next to the guarded files.

Once sign-in is live, nginx serves the notebooks and scripts under /files/资料/研报复现代码/ only to signed-in
readers (see README.md). The code page shows everyone else the start of a file: the first 2 code cells of a
notebook, the first 30 lines of a script, and under the frosted login form a little more, blurred
(codeRender.mjs). This writes that much, and how long the whole file is, as one small JSON per file:

  <out>/<path under files/>.json   {"kind": "notebook" | "code", "text": "...", "total": N}

  notebook: the cells up to the 4th code cell that has code or output; total = such code cells in all
  code:     .py .yaml .yml .json: the first 70 lines; total = lines in all (a final line break is no line)

  python3 file_previews.py --files /var/www/quant/files --out /var/www/quant-previews/code
  python3 file_previews.py --files . --out .site-build/code-previews        on this machine, from the repository
  python3 file_previews.py --stdin x.ipynb < x.ipynb                       one file's preview on stdout (the dev server)

Run it after each sync of the files: a preview newer than its file is kept. --out must be outside files/
(the daily sync deletes what it does not know there). Files larger than 8 MB are skipped: the code page
offers them as downloads only.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

CODE_ROOT = "资料/研报复现代码"  # scripts/site/library_files.mjs
CODE_EXT = {".py", ".yaml", ".yml", ".json"}  # codeRender.mjs fileKind 'code'
SHOW_LIMIT = 8 * 1048576  # CodeViewer.vue: larger files are download-only
FREE_CELLS, TEASER_CELLS = 2, 2
FREE_LINES, TEASER_LINES = 30, 40


def joined(source) -> str:
    return "".join(source) if isinstance(source, list) else str(source or "")


def notebook_preview(text: str):
    nb = json.loads(text)
    cells = nb.get("cells") or []
    code = [i for i, c in enumerate(cells)
            if c.get("cell_type") == "code" and (joined(c.get("source")).strip() or c.get("outputs"))]
    keep = FREE_CELLS + TEASER_CELLS
    end = code[keep - 1] + 1 if len(code) > keep else len(cells)
    small = {k: v for k, v in nb.items() if k != "cells"}
    small["cells"] = cells[:end]
    return json.dumps(small, ensure_ascii=False, separators=(",", ":")), len(code)


def code_preview(text: str):
    body = text[:-1] if text.endswith("\n") else text
    body = body[:-1] if body.endswith("\r") else body
    lines = body.splitlines()
    head = "\n".join(lines[:FREE_LINES + TEASER_LINES])
    return head, len(lines)


def preview(path: Path, text=None):
    text = path.read_text(encoding="utf-8", errors="replace") if text is None else text
    if path.suffix.lower() == ".ipynb":
        body, total = notebook_preview(text)
        return {"kind": "notebook", "text": body, "total": total}
    body, total = code_preview(text)
    return {"kind": "code", "text": body, "total": total}


def run(files: Path, out: Path) -> int:
    made = kept = failed = 0
    root = files / CODE_ROOT
    for path in sorted(root.rglob("*")):
        suffix = path.suffix.lower()
        if not path.is_file() or path.is_symlink() and not path.resolve().is_file():
            continue
        if suffix != ".ipynb" and suffix not in CODE_EXT:
            continue
        if path.stat().st_size > SHOW_LIMIT:
            continue
        rel = path.relative_to(files).as_posix()
        target = out / (rel + ".json")
        if target.exists() and target.stat().st_mtime >= path.stat().st_mtime:
            kept += 1
            continue
        try:
            data = preview(path)
        except (ValueError, OSError) as exc:
            failed += 1
            sys.stderr.write(f"preview failed: {rel}: {type(exc).__name__}\n")
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".json.new")
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, target)
        made += 1
    print(f"code previews: {made} made, {kept} already there, {failed} failed")
    return 1 if failed and not made and not kept else 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--files", help="the folder served as /files/")
    parser.add_argument("--out", help="where the previews go (served as /code-previews/)")
    parser.add_argument("--stdin", metavar="NAME", help="read one file (named NAME) from stdin, write its preview to stdout")
    args = parser.parse_args(argv)
    if args.stdin:
        sys.stdout.write(json.dumps(preview(Path(args.stdin), sys.stdin.read()), ensure_ascii=False))
        return 0
    if not (args.files and args.out):
        parser.error("--files and --out are required")
    files, out = Path(args.files).resolve(), Path(args.out).resolve()
    # the server's files/ folder is cleaned by the daily sync; the repository (local preview) is not
    if out == files or (files.name == "files" and files in out.parents) or (files / CODE_ROOT) in out.parents:
        raise SystemExit("--out must be outside --files: the daily sync deletes what it does not know there")
    return run(files, out)


if __name__ == "__main__":
    sys.exit(main())
