"""Where the site's working data is kept between runs.

The data packages (news items, conference papers, journal papers, the scholar directory, the
full-text readings) were kept in GitHub Releases of this repository, one release per package.
With HF_DATA_REPO set they live in a private Hugging Face dataset instead, one folder per package
under the same names:

    <dataset>/<package>/<file>        e.g.  <dataset>/journals-data/journals-site.json

    python -m scripts.data_packages where             # which place is in use
    python -m scripts.data_packages push PACKAGE DIR  # upload the files in DIR to <dataset>/PACKAGE/
    python -m scripts.data_packages pull PACKAGE DIR  # download every file of <dataset>/PACKAGE/ into DIR

HF_DATA_REPO  the dataset, "owner/name". Unset: everything works as before, from the releases.
HF_TOKEN      a token that may read it (and write it, for push). Without the variable the login
              kept by huggingface_hub is used, if that library is installed.
HF_ENDPOINT   another address for Hugging Face (default https://huggingface.co).

Reading uses the standard library only: the site build installs no extras. push and pull need
huggingface_hub. A file the dataset does not have yet is read from the release, so a package can
move over before all of its files have.
"""

from __future__ import annotations

import argparse
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Optional


class DataPackageError(RuntimeError):
    """The private dataset is set but cannot be read: never treated as 'no data yet'."""


def dataset() -> str:
    return os.environ.get("HF_DATA_REPO", "").strip()


def endpoint() -> str:
    return (os.environ.get("HF_ENDPOINT", "").strip() or "https://huggingface.co").rstrip("/")


def token() -> str:
    value = os.environ.get("HF_TOKEN", "").strip()
    if value:
        return value
    try:
        from huggingface_hub import get_token
    except ImportError:
        return ""
    return get_token() or ""


def split(url: str) -> tuple:
    """(package, file) of a release download address …/releases/download/<package>/<file>."""
    parts = urllib.parse.urlsplit(url).path.split("/")
    if len(parts) < 2 or "download" not in parts[:-2]:
        raise ValueError(f"not a release download address: {url}")
    return urllib.parse.unquote(parts[-2]), urllib.parse.unquote(parts[-1])


class _SameHostAuth(urllib.request.HTTPRedirectHandler):
    """Large files are answered with a redirect to a signed address on another host. The token
    is for Hugging Face only: it is dropped as soon as a redirect leaves the first host."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None and urllib.parse.urlsplit(newurl).netloc != urllib.parse.urlsplit(req.full_url).netloc:
            new.headers = {k: v for k, v in new.headers.items() if k.lower() != "authorization"}
        return new


def public(url: str, agent: str = "iqf-packages", timeout: int = 60) -> Optional[bytes]:
    """The body at a public address, or None for 404."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": agent}), timeout=timeout) as response:
            return response.read()
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise


def private(repo: str, package: str, name: str, agent: str = "iqf-packages", timeout: int = 60, open_url=None) -> Optional[bytes]:
    """The file from the private dataset, or None if the dataset is readable and has no such file.

    Anything else is an error. A token that cannot see the dataset is answered 404 as well
    ("repository not found"), so the two are told apart by the X-Error-Code header: taking that
    answer for "no data yet" would publish the site with its pages empty.
    """
    secret = token()
    if not secret:
        raise DataPackageError("HF_DATA_REPO is set but there is no Hugging Face token: set HF_TOKEN, or log in with huggingface_hub")
    address = f"{endpoint()}/datasets/{repo}/resolve/main/{urllib.parse.quote(package)}/{urllib.parse.quote(name)}"
    request = urllib.request.Request(address, headers={"User-Agent": agent, "Authorization": f"Bearer {secret}"})
    open_url = open_url or urllib.request.build_opener(_SameHostAuth).open
    try:
        with open_url(request, timeout=timeout) as response:
            return response.read()
    except urllib.error.HTTPError as exc:
        if exc.code == 404 and (exc.headers.get("X-Error-Code") or "") == "EntryNotFound":
            return None
        reason = exc.headers.get("X-Error-Code") or exc.reason
        raise DataPackageError(f"cannot read {package}/{name} from the private dataset: HTTP {exc.code} ({reason}). "
                               "Check that HF_TOKEN is valid and may read the dataset named by HF_DATA_REPO.") from None
    except urllib.error.URLError as exc:
        raise DataPackageError(f"cannot reach the private dataset for {package}/{name}: {exc.reason}") from None


def fetch(url: str, agent: str = "iqf-packages", timeout: int = 60) -> Optional[bytes]:
    """The body of one data package file, or None if no place has it (the first run).

    url is the file's release download address; with HF_DATA_REPO set the same package and file
    name are read from the private dataset first.
    """
    repo = dataset()
    if repo:
        package, name = split(url)
        body = private(repo, package, name, agent, timeout)
        if body is not None:
            return body
    return public(url, agent, timeout)


def _api():
    repo = dataset()
    if not repo:
        raise SystemExit("HF_DATA_REPO is not set: there is no private dataset to use")
    try:
        from huggingface_hub import HfApi
    except ImportError:
        raise SystemExit("push and pull need huggingface_hub: pip install huggingface_hub")
    return repo, HfApi(token=token() or None)


def push(package: str, directory: Path) -> list:
    """Upload every file in directory to <dataset>/<package>/. Files already there under other
    names are kept, as `gh release upload --clobber` kept them."""
    repo, api = _api()
    names = sorted(p.name for p in directory.iterdir() if p.is_file())
    if not names:
        raise SystemExit(f"nothing to upload in {directory}")
    api.upload_folder(folder_path=str(directory), path_in_repo=package, repo_id=repo, repo_type="dataset",
                      allow_patterns=names, commit_message=f"{package}: update")
    return names


def pull(package: str, directory: Path) -> list:
    repo, api = _api()
    from huggingface_hub import hf_hub_download
    names = sorted(f.rsplit("/", 1)[1] for f in api.list_repo_files(repo, repo_type="dataset") if f.startswith(package + "/") and f.count("/") == 1)
    directory.mkdir(parents=True, exist_ok=True)
    for name in names:
        path = hf_hub_download(repo, f"{package}/{name}", repo_type="dataset", token=token() or None)
        (directory / name).write_bytes(Path(path).read_bytes())
    return names


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("where", "push", "pull"))
    parser.add_argument("package", nargs="?")
    parser.add_argument("directory", nargs="?")
    args = parser.parse_args(argv)
    if args.command == "where":
        print("private dataset (HF_DATA_REPO is set)" if dataset() else "GitHub releases (HF_DATA_REPO is not set)")
        return 0
    if not args.package or not args.directory:
        parser.error(f"{args.command} needs a package name and a folder")
    done = (push if args.command == "push" else pull)(args.package, Path(args.directory))
    print(f"{'uploaded' if args.command == 'push' else 'downloaded'}: " + ", ".join(done))
    return 0


if __name__ == "__main__":
    sys.exit(main())
