#!/usr/bin/env python3
"""Has main moved on since this build began, and will a later run publish it?

    python3 scripts/site/check_superseded.py            # in the workflow, after the checkout

A site build takes a quarter of an hour. When main gets another commit meanwhile, this build can no
longer be published (check_release_freshness.py refuses it). If a later run of the deployment
workflow already waits for that commit, this one has nothing left to do: it stops early and is
shown as skipped, not failed. If no later run is in sight (the newer commit touched nothing the
workflow watches, or GitHub cannot be asked), the build goes on and the deploy jobs decide, as before:
a change that nobody will publish must stay visible as a failure.

Prints one word and, under GitHub Actions, writes `stale=true` to the step's outputs when it is
`superseded`:
  current      this commit is still the tip of main
  superseded   main moved on and a later run will publish it
  unknown      main moved on, or could not be read, and no later run was found
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

WAITING = {"queued", "in_progress", "waiting", "pending", "requested"}
WORKFLOW = ".github/workflows/deploy-site.yml"
SHA = re.compile(r"[0-9a-f]{40}|[0-9a-f]{64}")


def decide(head: str, tip: str | None, runs: list | None, own_run: str) -> str:
    """`runs` are the workflow runs GitHub lists for the tip commit; None when it could not be asked."""
    if not tip or not SHA.fullmatch(tip) or not SHA.fullmatch(head or ""):
        return "unknown"
    if tip == head:
        return "current"
    for run in runs or []:
        if not isinstance(run, dict):
            continue
        later = str(run.get("id")) != str(own_run) and run.get("head_sha") == tip
        if later and run.get("status") in WAITING and str(run.get("path", "")).split("@")[0] == WORKFLOW:
            return "superseded"
    return "unknown"


def git(*args: str) -> str | None:
    try:
        done = subprocess.run(["git", *args], check=True, capture_output=True, text=True, timeout=30,
                              env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    except (OSError, subprocess.SubprocessError):
        return None   # Git's stderr can include a credential-bearing remote URL; never print it.
    return done.stdout.strip()


def runs_for(repo: str, sha: str, token: str | None) -> list | None:
    request = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/actions/runs?head_sha={sha}&per_page=50",
        headers={"Accept": "application/vnd.github+json", **({"Authorization": "Bearer " + token} if token else {})})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            listed = json.loads(response.read(2_000_000)).get("workflow_runs")
    except (urllib.error.URLError, OSError, ValueError, AttributeError):
        return None
    return listed if isinstance(listed, list) else None


def main() -> None:
    head = git("rev-parse", "HEAD") or ""
    listed = git("ls-remote", "origin", "refs/heads/main") or ""
    tip = listed.split()[0] if listed else None
    repo = os.environ.get("GITHUB_REPOSITORY", "")
    runs = None
    if tip and tip != head and re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        runs = runs_for(repo, tip, os.environ.get("GITHUB_TOKEN"))
    answer = decide(head, tip, runs, os.environ.get("GITHUB_RUN_ID", ""))
    print(answer)
    if answer == "superseded":
        print(f"::notice title=Skipped::main is now at {tip[:8]} and a later run publishes it; this build stops here")
        if os.environ.get("GITHUB_OUTPUT"):
            with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
                out.write("stale=true\n")
    elif answer == "unknown" and tip and tip != head:
        print("::warning title=Main has moved on::no later deployment run was found for the new commit; "
              "this build continues and the deploy jobs will refuse it if it is outdated")


if __name__ == "__main__":
    sys.exit(main())
