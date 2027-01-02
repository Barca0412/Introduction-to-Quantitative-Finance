"""Keep the previous builds' scripts and styles on the server for two days after a release.

Every build renames the scripts whose contents changed (about 260 files a release on 2026-12-31),
and the release removes the old names. A tab opened before the release still asks for them: on
2026-12-31, 20 visitors got a 404 for such a file right after a release. This keeps each old file
for KEEP_HOURS after the last build that had it, then lets the release remove it as before.

The list of what each file was last seen in lives on the site itself, /asset-history.txt, one
"<unix time> <path>" line per file, so the next release can read it back over HTTPS:

    python3 scripts/site/asset_history.py SITE_DIR PREVIOUS RULES

  SITE_DIR  the build about to be sent; asset-history.txt is written into it
  PREVIOUS  the live /asset-history.txt (an empty or missing file: nothing is kept this time)
  RULES     rsync filter rules written here, one "P /assets/..." line per old file to keep

Anything unexpected in PREVIOUS (a damaged download, an unknown path) is skipped, never kept, so
the worst case is the old behaviour: the previous build's files are removed at once.
"""
from __future__ import annotations

import argparse
import re
import sys
import time
from pathlib import Path

KEEP_HOURS = 48
HEADER = "# iqf asset history v1"
# Build file names are ASCII; anything else (or a wildcard rsync would expand) is never kept.
SAFE_PATH = re.compile(r"^assets/[A-Za-z0-9_][A-Za-z0-9_./-]*$")


def current_files(site: Path) -> list[str]:
    root = site / "assets"
    if not root.is_dir():
        return []
    return sorted(p.relative_to(site).as_posix() for p in root.rglob("*") if p.is_file())


def read_previous(path: Path) -> dict[str, int]:
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError):
        return {}
    if not lines or lines[0].strip() != HEADER:
        return {}
    seen: dict[str, int] = {}
    for line in lines[1:]:
        stamp, _, name = line.partition(" ")
        if stamp.isdigit() and SAFE_PATH.match(name) and ".." not in name.split("/"):
            seen[name] = max(int(stamp), seen.get(name, 0))
    return seen


def plan(current: list[str], previous: dict[str, int], now: int, keep_hours: int = KEEP_HOURS) -> tuple[dict[str, int], list[str]]:
    """The new history, and the old files to keep (in no build any more, seen within keep_hours)."""
    history = {name: now for name in current}
    present = set(current)
    keep = sorted(name for name, at in previous.items()
                  if name not in present and 0 <= now - at < keep_hours * 3600)
    for name in keep:
        history[name] = previous[name]
    return history, keep


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("site", type=Path)
    parser.add_argument("previous", type=Path)
    parser.add_argument("rules", type=Path)
    parser.add_argument("--now", type=int, default=None, help="unix time (tests)")
    parser.add_argument("--keep-hours", type=int, default=KEEP_HOURS)
    args = parser.parse_args(argv)
    now = int(time.time()) if args.now is None else args.now
    current = current_files(args.site)
    if not current:
        print("asset history: the build has no assets/ folder", file=sys.stderr)
        return 1
    previous = read_previous(args.previous)
    history, keep = plan(current, previous, now, args.keep_hours)
    lines = [HEADER] + [f"{history[name]} {name}" for name in sorted(history)]
    listing = args.site / "asset-history.txt"
    listing.write_text("\n".join(lines) + "\n", encoding="utf-8")
    # deploy_server.sh runs under umask 077 (it handles a key), and rsync -a carries the mode over: without this
    # nginx cannot read the list, the next release gets a 404 for it and keeps nothing (2027-01-01, first release).
    listing.chmod(0o644)
    args.rules.write_text("".join(f"P /{name}\n" for name in keep), encoding="utf-8")
    note = "no usable history from the live site" if not previous else f"{len(previous)} files in the live history"
    print(f"asset history: {len(current)} files in this build, {len(keep)} older ones kept for up to {args.keep_hours} h ({note})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
