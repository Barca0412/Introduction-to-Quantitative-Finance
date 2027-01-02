#!/usr/bin/env bash
# Puts a new version of the account service (agent/account.mjs) in place, and goes back by itself when the
# new one does not behave. Run on the server that has the login service, as root:
#
#   sudo bash switch-account.sh finpaperradar-<release>.tgz            # try it, switch, check, go back if needed
#   sudo bash switch-account.sh finpaperradar-<release>.tgz --check-only   # try it beside the live one, change nothing
#
#   --base DIR     where the versions are kept (default /opt/finpaperradar-prod; "current" there is a link)
#   --unit NAME    the systemd service (default finpaperradar-account-prod)
#   --trial-port N a free local port for the trial (default 8799)
#
# What it does, in this order:
#   1. unpacks the package beside the other versions (nothing running is touched);
#   2. starts the new version on the trial port with the live service's own settings and a state directory
#      of its own, and asks it what a reader's browser would ask: see checks() below;
#   3. only when every answer is right: points "current" at the new version and restarts the service
#      (readers cannot sign in for about a second);
#   4. asks the live service the same questions. Any wrong answer: "current" goes back to the version
#      before, the service is restarted on it, and the script ends with 1.
# No mail is sent: the only code asked for is for a throwaway mailbox, which must be refused.
set -euo pipefail

BASE=/opt/finpaperradar-prod UNIT=finpaperradar-account-prod TRIAL_PORT=8799 CHECK_ONLY=0 PACKAGE=
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE=$2; shift 2 ;;
    --unit) UNIT=$2; shift 2 ;;
    --trial-port) TRIAL_PORT=$2; shift 2 ;;
    --check-only) CHECK_ONLY=1; shift ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) PACKAGE=$1; shift ;;
  esac
done
[ -n "$PACKAGE" ] && [ -f "$PACKAGE" ] || { echo "usage: sudo bash switch-account.sh PACKAGE.tgz [--check-only]" >&2; exit 2; }
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 2; }
command -v systemd-run >/dev/null || { echo "systemd-run is needed" >&2; exit 2; }

RELEASE=$(tar -xzOf "$PACKAGE" finpaperradar/RELEASE | tr -d '[:space:]')
case "$RELEASE" in ''|*[!0-9A-Za-z.-]*) echo "the package has no usable RELEASE" >&2; exit 2 ;; esac
NEW=$BASE/$RELEASE
PREVIOUS=$(readlink -f "$BASE/current")
LIVE_PORT=$(systemctl cat "$UNIT" | sed -n 's/^ExecStart=.*--port[= ]\([0-9][0-9]*\).*/\1/p' | tail -1)
[ -n "$LIVE_PORT" ] || { echo "cannot tell which port $UNIT listens on" >&2; exit 2; }
NODE=$(systemctl cat "$UNIT" | sed -n 's/^ExecStart=\(\S*\) .*/\1/p' | tail -1)
echo "package $RELEASE; live now: $(basename "$PREVIOUS") on port $LIVE_PORT"

# What a reader's browser asks. $1: port. Prints what is wrong; returns 1 when anything is.
checks() {
  local port=$1 wrong=0 health issuer api got
  health=$(curl -s -m 5 "http://127.0.0.1:$port/healthz" || true)
  case "$health" in *'"sign_in":true'*) ;; *) echo "  /healthz: sign-in is not on (${health:-no answer})"; wrong=1 ;; esac
  issuer=$(printf '%s' "$health" | sed -n 's/.*"issuer":"\([^"]*\)".*/\1/p')
  api=http://127.0.0.1:$port$(printf '%s' "$issuer" | sed -E 's#^https?://[^/]+##; s#/$##')/api
  got=$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$api/me" || true)
  [ "$got" = 200 ] || { echo "  GET /me answered $got, not 200"; wrong=1; }
  got=$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$api/count" || true)
  [ "$got" = 200 ] || { echo "  GET /count answered $got, not 200 (the login service cannot be asked)"; wrong=1; }
  got=$(curl -s -m 10 -X POST -H 'Content-Type: application/json' -d '{"email":"switch-check@guerrillamail.com"}' "$api/code" || true)
  case "$got" in *email_disposable*) ;; *) echo "  a code for a throwaway mailbox was not refused (${got:-no answer})"; wrong=1 ;; esac
  got=$(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"email":"not-an-address"}' "$api/code" || true)
  [ "$got" = 400 ] || { echo "  a code for a malformed address answered $got, not 400"; wrong=1; }
  return $wrong
}
wait_for() { local port=$1 i; for i in $(seq 1 30); do curl -s -m 2 -o /dev/null "http://127.0.0.1:$port/healthz" && return 0; sleep 0.5; done; return 1; }

# 1. Unpack.
if [ ! -d "$NEW" ]; then
  mkdir "$NEW"
  tar -xzf "$PACKAGE" -C "$NEW" --strip-components 1 --no-same-owner
  chown -R root:root "$NEW"
fi
[ -f "$NEW/agent/account.mjs" ] && [ -d "$NEW/agent/node_modules" ] || { echo "$NEW does not hold a whole package" >&2; exit 1; }

# 2. Try it beside the live one, with the live one's settings.
TRIAL=$UNIT-trial
props=(-p DynamicUser=yes -p "StateDirectory=$TRIAL" -p "WorkingDirectory=$NEW" -p MemoryMax=192M)
while IFS= read -r line; do
  file=${line%% (*}; [ -n "$file" ] && props+=(-p "EnvironmentFile=-$file")
done < <(systemctl show "$UNIT" -p EnvironmentFiles --value | tr ' ' '\n' | grep '^/' || true)
for pair in $(systemctl show "$UNIT" -p Environment --value); do
  case "$pair" in FPR_ACCOUNT_STATE_DIR=*) ;; *) props+=(-E "$pair") ;; esac
done
systemctl stop "$TRIAL" 2>/dev/null || true
systemd-run --quiet --unit "$TRIAL" --collect "${props[@]}" -E "FPR_ACCOUNT_STATE_DIR=/var/lib/$TRIAL" "$NODE" agent/account.mjs --port "$TRIAL_PORT"
end_trial() { systemctl stop "$TRIAL" 2>/dev/null || true; rm -rf "/var/lib/private/$TRIAL" "/var/lib/$TRIAL"; }
trap end_trial EXIT
if ! wait_for "$TRIAL_PORT" || ! checks "$TRIAL_PORT"; then
  echo "the new version does not behave on the trial port; nothing was changed" >&2
  journalctl -u "$TRIAL" --no-pager -n 5 2>/dev/null | cut -c1-200 >&2 || true
  exit 1
fi
end_trial; trap - EXIT
echo "trial on port $TRIAL_PORT: every answer right"
[ "$CHECK_ONLY" = 1 ] && { echo "check only: nothing was changed"; exit 0; }
[ "$PREVIOUS" = "$NEW" ] && { echo "$RELEASE is already the live version"; exit 0; }

# 3. Switch, and 4. check the live service; go back when it is wrong.
ln -sfn "$NEW" "$BASE/current"
systemctl restart "$UNIT"
if wait_for "$LIVE_PORT" && checks "$LIVE_PORT"; then
  echo "live: $RELEASE. To go back: sudo ln -sfn $PREVIOUS $BASE/current && sudo systemctl restart $UNIT"
  exit 0
fi
echo "the live service does not behave on $RELEASE: going back to $(basename "$PREVIOUS")" >&2
ln -sfn "$PREVIOUS" "$BASE/current"
systemctl restart "$UNIT"
wait_for "$LIVE_PORT" && checks "$LIVE_PORT" && echo "back on $(basename "$PREVIOUS"), answering as before" >&2 || echo "STILL WRONG on the version before: look at journalctl -u $UNIT" >&2
exit 1
