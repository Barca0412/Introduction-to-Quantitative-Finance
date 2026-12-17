"""Code and model links the authors wrote in a paper's arXiv comment or abstract.

Only links spelled out in the text count: GitHub and GitLab repositories, and Hugging
Face models, datasets and spaces. Nothing is looked up or guessed, so a paper whose
code is only linked inside the PDF gets no link here.

The text comes from several sources (arXiv, ACL Anthology, publisher pages) and is
often a little broken: trailing full stops, ``.git``, LaTeX braces, "github. com",
sentences glued together ("RealFin.A 5-year ..."). Those are repaired; links that are
cut short ("https://github.com/" or only an account) are dropped.

    >>> code_urls({"comment": "Code: https://github.com/foo/bar.git."})
    ['https://github.com/foo/bar']
"""

from __future__ import annotations

import re
from typing import Any, Dict, List

MAX_URLS = 3

# GitHub/GitLab paths that are site pages, not an account.
_RESERVED_OWNERS = {
    "about", "apps", "collections", "enterprise", "explore", "features", "help", "login",
    "marketplace", "orgs", "pricing", "search", "settings", "sponsors", "topics", "trending",
    "users", "-",
}
# Hugging Face paths that are not a model, dataset or space.
_HF_PAGES = {
    "blog", "chat", "collections", "docs", "join", "learn", "login", "models", "organizations",
    "papers", "posts", "pricing", "settings", "tasks",
}
# A capitalised word glued to the repo name by a missing space after a full stop:
# "available at https://github.com/x/RealFin.A 5-year bond ...".
_GLUED_WORD = re.compile(r"\.(A|An|The|This|These|We|Our|In|It|Its|To|For|Code|Data|Experiments|Results)$")

_LINK = re.compile(
    r"(?<![\w.@-])(?:https?://|//)?(?:www\.)?"
    r"(?P<host>github\.com|gitlab\.com|huggingface\.co|hf\.co)/(?P<path>[A-Za-z0-9_./-]+)",
    re.IGNORECASE,
)
_OWNER = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9_])?$")
_NAME = re.compile(r"^[A-Za-z0-9_.-]+$")


def _repair(text: str) -> str:
    """Undo the spacing damage seen in harvested abstracts."""
    text = re.sub(r"\b(https?):\s+//", r"\1://", text, flags=re.IGNORECASE)
    text = re.sub(r"\b(github|gitlab)\.\s+com\b", r"\1.com", text, flags=re.IGNORECASE)
    text = re.sub(r"\bhuggingface\.\s+co\b", "huggingface.co", text, flags=re.IGNORECASE)
    # "github.com/owner/ Repo/": a space after the account; joined only when the next
    # word ends in "/" too, so ordinary words after a bare account link stay apart.
    return re.sub(r"\b((?:github|gitlab)\.com/[A-Za-z0-9_.-]+/)\s+([A-Za-z0-9_.-]+/)", r"\1\2", text,
                  flags=re.IGNORECASE)


def _clean_name(name: str, glued: bool) -> str:
    name = name.rstrip(".")
    if glued:
        name = _GLUED_WORD.sub("", name)
    if name.lower().endswith(".git"):
        name = name[:-4]
    return name.rstrip(".")


def _normalize(host: str, path: str, glued: bool) -> str:
    """Canonical repository/model URL, or "" when the link names none."""
    host = host.lower()
    parts = [part for part in path.split("/") if part]
    if host in ("github.com", "gitlab.com"):
        if host == "gitlab.com" and "-" in parts:
            parts = parts[:parts.index("-")]  # gitlab.com/group/project/-/tree/main
        # GitHub: owner/repo, deeper paths (tree/, releases/) point into the same repo.
        # GitLab: groups can nest, so keep the path up to "/-/" (the last part may be glued).
        parts = parts[:2] if host == "github.com" else parts
        if len(parts) < 2 or parts[0].lower() in _RESERVED_OWNERS:
            return ""
        last_glued = glued and len(path.rstrip("/").split("/")) == len(parts)
        parts[-1] = _clean_name(parts[-1], last_glued)
        if not all(_OWNER.match(p) for p in parts[:-1]) or not _NAME.match(parts[-1] or "-"):
            return ""
        return f"https://{host}/" + "/".join(parts)
    # Hugging Face: model owner/name, or datasets|spaces/owner/name.
    kind = parts[0].lower() if parts else ""
    if kind in ("datasets", "spaces"):
        parts = [kind] + parts[1:3]
        need = 3
    else:
        parts = parts[:2]
        need = 2
    if len(parts) < need or kind in _HF_PAGES:
        return ""
    parts[-1] = _clean_name(parts[-1], glued and len(path.rstrip("/").split("/")) == len(parts))
    if not all(_NAME.match(p or "-") for p in parts):
        return ""
    return "https://huggingface.co/" + "/".join(parts)


def extract_code_urls(text: str) -> List[str]:
    """Code/model links written in ``text``, canonical and in order, without repeats."""
    text = _repair(text or "")
    urls: List[str] = []
    seen = set()
    for match in _LINK.finditer(text):
        path = match.group("path").rstrip(".,;:!?")
        # A glued word is followed by the rest of its sentence ("RealFin.A 5-year"), never
        # by the full stop that ends the sentence ("see github.com/x/Foo.A.").
        end = match.start("path") + len(path)
        after = text[end:end + 1]
        glued = after == "" or after.isspace()
        url = _normalize(match.group("host"), path, glued)
        if url and url.lower() not in seen:
            seen.add(url.lower())
            urls.append(url)
    return urls


def code_urls(paper: Dict[str, Any], limit: int = MAX_URLS) -> List[str]:
    """Links from the arXiv comment first, then the abstract; at most ``limit``."""
    urls: List[str] = []
    for field in ("comment", "abstract"):
        for url in extract_code_urls(str(paper.get(field) or "")):
            if url.lower() not in {u.lower() for u in urls}:
                urls.append(url)
    return urls[:limit]


def is_source_code(url: str) -> bool:
    """GitHub/GitLab repositories (code), as opposed to Hugging Face models and datasets."""
    return url.startswith(("https://github.com/", "https://gitlab.com/"))
