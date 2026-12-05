#!/bin/bash
# Trigger a daily workflow at a fixed time from our own server.
#
# GitHub's own schedule has started these workflows 8–23 hours late, so cron on the
# server calls them every day with auto=true. If the late schedule already did today's
# run, the workflow's guard job skips it.
#   - FinPaperRadar: daily-arxiv.yml at 03:10 UTC (11:10 Beijing), the default
#   - news pages:    WORKFLOW=news-daily.yml at 02:40 UTC (10:40 Beijing)
#
# Token: a fine-grained GitHub token limited to this one repository, with only
# "Actions: Read and write". It is read from TOKEN_FILE and never printed.
# Install and test steps: scripts/site/trigger/README.md
set -u

REPO="Barca0412/Introduction-to-Quantitative-Finance"
WORKFLOW="${WORKFLOW:-daily-arxiv.yml}"
TOKEN_FILE="${TOKEN_FILE:-/etc/iqf/github-dispatch-token}"
LOG="${LOG:-/var/log/iqf-daily-dispatch.log}"

case "$WORKFLOW" in
  daily-arxiv.yml|news-daily.yml) ;;
  *) echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) error: unknown workflow $WORKFLOW" >> "$LOG"; exit 1 ;;
esac

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >> "$LOG"; }

if [ ! -r "$TOKEN_FILE" ]; then
  log "error: token file $TOKEN_FILE is missing or unreadable"
  exit 1
fi

body=$(mktemp)
trap 'rm -f "$body"' EXIT

# Up to 3 tries, 2 minutes apart: the server's route to api.github.com is not always reliable.
for attempt in 1 2 3; do
  code=$(curl -sS --max-time 30 -o "$body" -w '%{http_code}' -X POST \
    -H "Authorization: Bearer $(cat "$TOKEN_FILE")" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches" \
    -d '{"ref":"main","inputs":{"auto":"true"}}' 2>>"$LOG")
  if [ "$code" = "204" ]; then
    log "ok: dispatched ${WORKFLOW} (attempt ${attempt})"
    exit 0
  fi
  log "attempt ${attempt} failed: HTTP ${code} $(head -c 300 "$body" | tr '\n' ' ')"
  [ "$attempt" -lt 3 ] && sleep 120
done
exit 1
