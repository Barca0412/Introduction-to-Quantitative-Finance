"""Library files kept outside Git (data/library/external.json) <-> the Hugging Face dataset.

    python3 scripts/site/library_hf.py push            upload the local copies (run by a maintainer)
    python3 scripts/site/library_hf.py fetch <dir>     download them into <dir> (the deploy job)

The dataset is named by HF_LIBRARY_REPO (e.g. "owner/iqf-library"); HF_TOKEN must be allowed to
read it (fetch) or write it (push). `push` creates the dataset as private if it does not exist.
It is private (2027-01-01): sell-side reports, their code and papers whose license does not let
anybody have them. The web server cannot download a private dataset (the mirror it uses reads
public ones only), so after `push` the new or changed files are sent to the server by hand, into
the folder its daily sync checks (scripts/site/server_library_sync.md, "新增或改动研报库文件").
Every file is checked against its SHA-256 in external.json: fetch fails when one is missing or
differs, so a deploy never publishes a partial or altered library.
"""
import hashlib
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXTERNAL = ROOT / "data" / "library" / "external.json"


def listed():
    return json.loads(EXTERNAL.read_text(encoding="utf-8"))["files"]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def config():
    repo = os.environ.get("HF_LIBRARY_REPO", "").strip()
    token = os.environ.get("HF_TOKEN", "").strip() or None
    if not repo:
        raise SystemExit("HF_LIBRARY_REPO is not set: the library files kept outside Git have nowhere to come from")
    return repo, token


def check(base: Path, files):
    bad = [e["path"] for e in files if not (base / e["path"]).is_file()
           or (base / e["path"]).stat().st_size != e["size"] or sha256(base / e["path"]) != e["sha256"]]
    return bad


def push():
    from huggingface_hub import HfApi
    repo, token = config()
    files = listed()
    bad = check(ROOT, files)
    if bad:
        raise SystemExit(f"{len(bad)} local copies missing or different from external.json, e.g. {bad[0]}")
    api = HfApi(token=token)
    api.create_repo(repo, repo_type="dataset", private=True, exist_ok=True)
    # A lasting folder (git-ignored), so an interrupted upload resumes where it stopped.
    stage = ROOT / ".library-upload"
    if True:
        for e in files:  # only the listed files, under their repository paths
            target = stage / e["path"]
            target.parent.mkdir(parents=True, exist_ok=True)
            if not target.exists():
                os.link(ROOT / e["path"], target)
        (stage / "external.json").write_bytes(EXTERNAL.read_bytes())
        # upload_large_folder (resumable) is not in every version of huggingface_hub; upload_folder is.
        if hasattr(api, "upload_large_folder"):
            api.upload_large_folder(repo_id=repo, repo_type="dataset", folder_path=str(stage))
        else:
            api.upload_folder(repo_id=repo, repo_type="dataset", folder_path=str(stage), commit_message="Library files")
    print(f"Uploaded {len(files)} files to https://huggingface.co/datasets/{repo}")
    print("The web server does not download this dataset: send the new or changed files to it as well, "
          "see scripts/site/server_library_sync.md.")


def pattern(path: str) -> str:
    """A file name as an exact allow_patterns match (fnmatch reads [ ] * ? as wildcards)."""
    return "".join(f"[{c}]" if c in "[]*?" else c for c in path)


def fetch(dest: Path):
    from huggingface_hub import snapshot_download
    repo, token = config()
    files = listed()
    dest.mkdir(parents=True, exist_ok=True)
    missing = check(dest, files)
    if missing:
        snapshot_download(repo, repo_type="dataset", token=token, local_dir=str(dest),
                          allow_patterns=[pattern(p) for p in missing], max_workers=8)
    bad = check(dest, files)
    if bad:
        raise SystemExit(f"{len(bad)} library files missing or different after download, e.g. {bad[0]}")
    print(f"Library files ready: {len(files)} in {dest} ({len(missing)} downloaded)")


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "push":
        push()
    elif len(sys.argv) >= 3 and sys.argv[1] == "fetch":
        fetch(Path(sys.argv[2]))
    else:
        raise SystemExit(__doc__)
