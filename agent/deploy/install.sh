#!/usr/bin/env bash
# Installs or updates the online MCP service on the server that hosts the site.
#
#   bash install.sh --check    look at the server and say what would happen; changes nothing
#   sudo bash install.sh       install, or update to the version in this folder
#   sudo bash install.sh --remove   take it out again (the usage records stay)
#
# Touches only: /opt/finpaperradar, /var/lib/finpaperradar, the finpaperradar service
# and user, /etc/nginx/conf.d/finpaperradar-log.conf, /etc/nginx/snippets/finpaperradar-*.conf
# and one include line in the site's nginx file (a copy is kept, and put back if nginx
# does not accept the result).
set -euo pipefail

NODE_VERSION=v24.24.0   # only fetched when the server has no Node.js 20+; hashes from nodejs.org SHASUMS256.txt
NODE_SHA_x64=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937
NODE_SHA_arm64=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8

# R is empty on a real server; the rehearsal in test/install.test.mjs points it at a folder.
R="${FPR_TEST_ROOT:-}"
BASE="$R/opt/finpaperradar"
STATE="$R/var/lib/finpaperradar"
UNIT="$R/etc/systemd/system/finpaperradar.service"
NGINX="$R/etc/nginx"
SITE_CONF="${SITE_CONF:-$NGINX/conf.d/quant.hfthnu.com.conf}"
DATA="$R/var/www/quant/data/v1/catalog.json"
HEALTH="${FPR_HEALTH:-http://127.0.0.1:8732/healthz}"
INCLUDE='include /etc/nginx/snippets/finpaperradar-locations.conf;'
ANCHOR='^[[:space:]]*location[[:space:]]+(=[[:space:]]*|\^~[[:space:]]*)?/api/subscribe/'
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$(cd "$HERE/../.." && pwd)"

say()  { printf '%s\n' "$*"; }
fail() { printf '出错：%s\n' "$*" >&2; exit 1; }
node_ok() { [[ -x "$1" ]] && "$1" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' 2>/dev/null; }
# /usr, /opt and /usr/local only: the service cannot see anything under /home.
find_node() { local n; for n in "$BASE/node/bin/node" /usr/bin/node /usr/local/bin/node; do if node_ok "$n"; then printf '%s' "$n"; return 0; fi; done; return 1; }
anchors() { grep -cE "$ANCHOR" "$SITE_CONF" 2>/dev/null || true; }

check() {
  local n
  if n="$(find_node)"; then say "Node.js：$n $("$n" --version)"; else say "Node.js：没有 20 以上的版本，安装时会下载 $NODE_VERSION 到 $BASE/node（不影响系统里的其他程序）"; fi
  if [[ -f "$DATA" ]]; then say "网站数据：已有 $DATA"; else say "网站数据：还没有 $DATA。网站部署新版后才会出现，服务可以先装，数据到了会自动读"; fi
  if [[ ! -f "$SITE_CONF" ]]; then say "nginx：找不到 $SITE_CONF，需要用 SITE_CONF=… 指定"
  elif grep -qF "$INCLUDE" "$SITE_CONF"; then say "nginx：转发已经接好"
  elif [[ "$(anchors)" == 1 ]]; then say "nginx：会在 $SITE_CONF 的 location /api/subscribe/ 前面加一行 include"
  else say "nginx：在 $SITE_CONF 里找到 $(anchors) 处 /api/subscribe/，不自动改；安装后按提示手动加一行"; fi
  if [[ -L "$BASE/current" ]]; then say "当前版本：$(basename "$(readlink "$BASE/current")")"; else say "当前版本：未安装"; fi
}

fetch_node() {
  local arch sha name tmp url
  case "$(uname -m)" in x86_64) arch=x64; sha=$NODE_SHA_x64;; aarch64|arm64) arch=arm64; sha=$NODE_SHA_arm64;; *) fail "不认识的处理器 $(uname -m)，请先自行安装 Node.js 20 以上版本";; esac
  name="node-$NODE_VERSION-linux-$arch"; tmp="$(mktemp -d)"
  for url in "https://nodejs.org/dist/$NODE_VERSION" "https://registry.npmmirror.com/-/binary/node/$NODE_VERSION"; do
    say "下载 $url/$name.tar.gz"
    curl -fsSL --connect-timeout 15 --max-time 600 -o "$tmp/node.tgz" "$url/$name.tar.gz" || continue
    if printf '%s  %s\n' "$sha" "$tmp/node.tgz" | sha256sum -c --status; then
      rm -rf "$BASE/node.new"; mkdir -p "$BASE/node.new"
      tar -xzf "$tmp/node.tgz" -C "$BASE/node.new" --strip-components=1 --no-same-owner
      rm -rf "$BASE/node" "$tmp"; mv "$BASE/node.new" "$BASE/node"; return 0
    fi
    say "校验和不对，丢弃"
  done
  rm -rf "$tmp"; fail "Node.js 没有下载成功"
}

healthy() { # waits up to 20 s for the program to answer; prints its answer
  local i out
  for i in $(seq 1 "${FPR_WAIT:-20}"); do
    if out="$(curl -s --max-time 3 "$HEALTH")" && [[ "$out" == *'"version"'* ]]; then printf '%s' "$out"; return 0; fi
    sleep 1
  done
  return 1
}

reload_nginx() { nginx -t >/dev/null 2>&1 && systemctl reload nginx; }

install_nginx() {
  [[ -f "$SITE_CONF" ]] || { say "没有找到 $SITE_CONF，nginx 没有改。"; return 0; }
  local backup; backup="$STATE/nginx-before-$(date +%Y%m%d-%H%M%S).conf"
  mkdir -p "$NGINX/snippets"
  cp "$HERE/nginx/log.conf" "$NGINX/conf.d/finpaperradar-log.conf"
  cp "$HERE/nginx/proxy.conf" "$NGINX/snippets/finpaperradar-proxy.conf"
  cp "$HERE/nginx/locations.conf" "$NGINX/snippets/finpaperradar-locations.conf"
  if ! grep -qF "$INCLUDE" "$SITE_CONF"; then
    if [[ "$(anchors)" != 1 ]]; then
      say "请在 $SITE_CONF 的 HTTPS server 块里加一行："; say "    $INCLUDE"; say "然后运行：sudo nginx -t && sudo systemctl reload nginx"; return 0
    fi
    cp -p "$SITE_CONF" "$backup"
    local line; line="$(grep -nE "$ANCHOR" "$backup" | cut -d: -f1)"
    { head -n "$((line - 1))" "$backup"; printf '    %s\n' "$INCLUDE"; tail -n "+$line" "$backup"; } > "$SITE_CONF"
  fi
  if reload_nginx; then say "nginx：转发已生效"; return 0; fi
  nginx -t 2>&1 | tail -3 >&2 || true
  if [[ -f "$backup" ]]; then cp -p "$backup" "$SITE_CONF"; fi
  rm -f "$NGINX/conf.d/finpaperradar-log.conf" "$NGINX/snippets/finpaperradar-proxy.conf" "$NGINX/snippets/finpaperradar-locations.conf"
  fail "nginx 不接受新配置，已经改回原样。服务本身已装好，只是外面还访问不到"
}

install() {
  local release node before out
  release="$(cat "$SRC/RELEASE")"
  mkdir -p "$BASE/releases" "$STATE/usage" "$STATE/state"
  id finpaperradar >/dev/null 2>&1 || useradd --system --home-dir "$BASE" --no-create-home --shell /usr/sbin/nologin finpaperradar
  chown finpaperradar: "$STATE/usage" "$STATE/state"; chmod 700 "$STATE/usage" "$STATE/state"
  node="$(find_node)" || { fetch_node; node="$(find_node)" || fail "下载的 Node.js 不能运行"; }
  before="$(readlink "$BASE/current" 2>/dev/null || true)"
  if [[ "$SRC" != "$BASE/releases/$release" ]]; then
    rm -rf "$BASE/releases/$release.new"; mkdir "$BASE/releases/$release.new"
    cp -R "$SRC/." "$BASE/releases/$release.new/"
    rm -rf "$BASE/releases/$release"; mv "$BASE/releases/$release.new" "$BASE/releases/$release"
  fi
  chown -R root: "$BASE/releases/$release"; chmod -R u=rwX,go=rX "$BASE/releases/$release"
  ln -sfn "$BASE/releases/$release" "$BASE/current"
  sed "s#@NODE@#$node#" "$HERE/finpaperradar.service" > "$UNIT"
  systemctl daemon-reload; systemctl enable finpaperradar >/dev/null 2>&1; systemctl restart finpaperradar
  if ! out="$(healthy)"; then
    if [[ -n "$before" && "$before" != "$BASE/releases/$release" && -d "$before" ]]; then
      ln -sfn "$before" "$BASE/current"; systemctl restart finpaperradar
      fail "新版没有启动，已经换回 $(basename "$before")。原因看：journalctl -u finpaperradar -n 50"
    fi
    fail "服务没有启动。原因看：journalctl -u finpaperradar -n 50"
  fi
  say "服务：已启动 $release"; say "  $out"
  install_nginx
  # Keep the running version and the one before it.
  find "$BASE/releases" -mindepth 1 -maxdepth 1 -type d ! -path "$BASE/releases/$release" ! -path "${before:-/nonexistent}" -exec rm -rf {} +
  say "完成。从外面检查：curl -s https://quant.hfthnu.com/api/v1/ | head -c 200"
}

remove() {
  systemctl disable --now finpaperradar >/dev/null 2>&1 || true
  rm -f "$UNIT"; systemctl daemon-reload
  if [[ -f "$SITE_CONF" ]] && grep -qF "$INCLUDE" "$SITE_CONF"; then
    cp -p "$SITE_CONF" "$STATE/nginx-before-remove.conf"
    grep -vF "$INCLUDE" "$STATE/nginx-before-remove.conf" > "$SITE_CONF"
  fi
  rm -f "$NGINX/conf.d/finpaperradar-log.conf" "$NGINX/snippets/finpaperradar-proxy.conf" "$NGINX/snippets/finpaperradar-locations.conf"
  reload_nginx || say "nginx 没有重载成功，请运行 sudo nginx -t 查看"
  rm -rf "$BASE"
  say "已移除。调用记录还在 $STATE，不需要时自行删除。"
}

[[ "${1:-}" == --check ]] && { check; exit 0; }
[[ -n "$R" || "$(id -u)" == 0 ]] || fail "需要 sudo：sudo bash $0 ${1:-}"
case "${1:-}" in '') check; say ''; install;; --remove) remove;; *) fail "不认识的参数 $1";; esac
