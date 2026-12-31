#!/bin/bash
# Tests the YMD plugin in a throwaway Pi Roam on local Mac disk across Chromium and native macOS WKWebView.
#   test.sh                        every scenario
#   test.sh "1 default order"      the scenarios whose name starts so
#   test.sh types                  typecheck against installed Pi Roam's types
# PI_ROAM_APP, CHROMIUM_BIN, and TSC_BIN override the defaults below.
set -euo pipefail
umask 077

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
APP="${PI_ROAM_APP:-/Applications/Pi Roam.app}"
RUNTIME="$APP/Contents/Resources/runtime"
fail() { echo "$*" >&2; exit 1; }
[[ -d "$RUNTIME/pi-roam/node_modules" ]] || fail "Pi Roam isn't at $APP. Set PI_ROAM_APP."

# Keep these two lines apart: ../test-scripts.test.ts says why.
T="$(mktemp -d "${TMPDIR:-/tmp}/rbf-ymd.XXXXXX")"
T="$(cd "${T:?}" && pwd -P)"
trap 'pkill -9 -f "$T" 2>/dev/null || true; command rm -rf "$T"' EXIT
mkdir -p "$T/home" "$T/tmp"
ln -s "$RUNTIME/pi-roam/node_modules" "$T/node_modules"
echo '{ "type": "module" }' >"$T/package.json"
HOME="$T/home" PI_ROAM_APP="$APP" bash "$HERE/install.sh" >"$T/install.txt" 2>&1 || { cat "$T/install.txt"; fail "install.sh failed"; }
PLUGIN="$T/home/.config/pi/plugins/ahead-rbf-ymd"
command cp -R "$HERE/test" "$HERE/tsconfig.json" "$PLUGIN/"

if [[ "${1:-}" == types ]]; then
  TSC="${TSC_BIN:-$REPO/node_modules/typescript/bin/tsc}"
  if [[ ! -f "$TSC" ]]; then
    COMMON_GIT="$(git -C "$REPO" rev-parse --git-common-dir 2>/dev/null || true)"
    if [[ -n "$COMMON_GIT" && -f "$(dirname "$COMMON_GIT")/node_modules/typescript/bin/tsc" ]]; then
      TSC="$(dirname "$COMMON_GIT")/node_modules/typescript/bin/tsc"
    fi
  fi
  [[ -f "$TSC" ]] || fail "No TypeScript at $TSC. Set TSC_BIN or install this repo's packages first."
  cd "$PLUGIN"
  "$RUNTIME/node/bin/node" "$TSC" --noEmit -p . && echo "types: ok"
  exit
fi

CHROMIUM="${CHROMIUM_BIN:-$(ls -d "$HOME"/Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell 2>/dev/null | tail -1)}"
[[ -x "$CHROMIUM" ]] || fail "No headless Chromium. Set CHROMIUM_BIN."

WK="${TMPDIR:-/tmp}/rbf-ymd-webkit-$(shasum "$HERE/test/webkit.swift" | cut -c1-12)"
if [[ ! -x "$WK" ]]; then
  xcrun swiftc -O "$HERE/test/webkit.swift" -o "$WK.$$"
  mv "$WK.$$" "$WK"
fi

cd "$PLUGIN"
set +e
env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$T/home" TMPDIR="$T/tmp" LANG=en_US.UTF-8 \
  PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN="$CHROMIUM" WK_BIN="$WK" \
  SHARED="$T/home/.config/pi/plugins" PI_ROAM_APP="$APP" YMD_PLUGIN_SRC="$HERE" \
  "$RUNTIME/node/bin/node" --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register \
  --test --test-force-exit --test-timeout=90000 --test-reporter=spec ${1:+--test-name-pattern="^$1"} \
  test/*-test.ts 2>&1 | tee "$T/out.txt"
code=${PIPESTATUS[0]}
set -e

if [[ "$code" -eq 0 ]]; then
  grep '^ *[✔✖] ' "$T/out.txt" | grep -Ev -- '-test\.ts \(' | grep -E "^ *✔ (${1:-.})" >/dev/null || fail "No test passed for \"${1:-}\"."
  grep -Eq '^ℹ skipped 0' "$T/out.txt" || fail "Some tests were skipped."
fi
for _ in {1..20}; do pgrep -f "$T" >/dev/null || break; sleep 0.25; done
! pgrep -fl "$T" || fail "These are still running."
exit "$code"
