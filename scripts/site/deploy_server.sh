#!/usr/bin/env bash
# Invoked only by the explicitly authorized production deployment job.
set -euo pipefail
for name in DEPLOY_HOST DEPLOY_PORT DEPLOY_USER DEPLOY_TARGET DEPLOY_KNOWN_HOSTS DEPLOY_SSH_KEY; do
  if [[ -z "${!name:-}" ]]; then echo "::error::Missing deployment configuration: $name"; exit 1; fi
done
[[ "$DEPLOY_PORT" =~ ^[0-9]+$ ]] || { echo 'Invalid deployment port'; exit 1; }
[[ "$DEPLOY_HOST" =~ ^[a-zA-Z0-9.-]+$ && "$DEPLOY_USER" =~ ^[a-zA-Z0-9_-]+$ ]] || { echo 'Invalid deployment host/user'; exit 1; }
[[ "$DEPLOY_TARGET" == '/' || "$DEPLOY_TARGET" == '/var/www/quant/' ]] || { echo 'Deployment target must be the approved quant site directory'; exit 1; }
site_dir="${1:-.site-build/server}"
# Optional: the library PDFs staged by scripts/site/stage_files.mjs, synced to <webroot>/files/.
files_dir="${2:-}"
[[ -z "$files_dir" || -d "$files_dir" ]] || { echo "Missing staged files directory: $files_dir"; exit 1; }
[[ -f "$site_dir/index.html" && -f "$site_dir/arxiv-data/manifest.json" ]] || { echo 'Incomplete site artifact'; exit 1; }
secret_dir="$(mktemp -d)"
trap 'rm -rf "$secret_dir"' EXIT
umask 077
printf '%s\n' "$DEPLOY_SSH_KEY" > "$secret_dir/key"
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" > "$secret_dir/known_hosts"
unset DEPLOY_SSH_KEY
printf -v ssh_command 'ssh -i %q -p %q -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=%q' "$secret_dir/key" "$DEPLOY_PORT" "$secret_dir/known_hosts"
# One pass: --itemize-changes keeps the list of changed files in the job log, as the separate dry
# run used to (that run compared every file once more and took 1.7 minutes on 2026-12-21).
# Scope is restricted to the approved webroot.
# /files/ (the library PDFs) is synced on its own below, so the site sync neither sends nor deletes it.
# --checksum: every build rewrites every file, so all modification times differ while most
# contents are the same. Comparing contents skips the unchanged files instead of re-sending each
# one (on 2026-12-21 about 12,600 of 17,200 files were unchanged).
# --delete-delay, not --delete: plain --delete removes the previous build's scripts and styles while
# the new files are still travelling, and --delay-updates only puts the new pages in place at the
# end, so for the whole upload the old pages point at files that are gone (2026-12-29: the site did
# not load for about 20 minutes during a large release). With --delete-delay the old files stay
# until every new file is in place. Measured with GNU rsync 3.2 on 20,000 files: the old page had
# its files missing in 77% of samples with --delete, in none with --delete-delay.
# The previous builds' scripts and styles stay for two days, for tabs opened before this release
# (scripts/site/asset_history.py). The live list is read from the server itself, not through the
# CDN, so it is never a cached copy. Without it the old files are removed at once, as before.
site_host="$(python3 -c 'import sys, urllib.parse; print(urllib.parse.urlsplit(sys.argv[1]).hostname)' "${SITE_URL:-https://quant.hfthnu.com}")"
if ! curl -fsS --max-time 60 --connect-to "$site_host:443:$DEPLOY_HOST:443" "https://$site_host/asset-history.txt" -o "$secret_dir/asset-history.txt"; then
  echo "::warning::No asset history on the live site: the previous build's scripts are removed at once"
  : > "$secret_dir/asset-history.txt"
fi
python3 scripts/site/asset_history.py "$site_dir" "$secret_dir/asset-history.txt" "$secret_dir/keep-assets.rules"
rsync -az --checksum --delete-delay --delay-updates --exclude=/files/ --filter="merge $secret_dir/keep-assets.rules" --itemize-changes -e "$ssh_command" "$site_dir/" "$DEPLOY_USER@$DEPLOY_HOST:$DEPLOY_TARGET"
if [[ -n "$files_dir" ]]; then
  # Only new and changed PDFs travel; a PDF removed from the repository is removed here too.
  # -L: the staged folder may hold links; the server gets plain files.
  rsync -azL --delete --delay-updates --stats -e "$ssh_command" "$files_dir/" "$DEPLOY_USER@$DEPLOY_HOST:${DEPLOY_TARGET%/}/files/"
fi
# Before verifying: once the public address goes through the CDN, the check below would otherwise
# read the previous pages. Does nothing while CDN_DOMAIN is not set.
python3 scripts/site/cdn_refresh.py purge
unset TENCENT_CDN_SECRET_ID TENCENT_CDN_SECRET_KEY
python3 scripts/site/verify_deployment.py "$site_dir" "${SITE_URL:-https://quant.hfthnu.com}" ${files_dir:+"$files_dir"}
