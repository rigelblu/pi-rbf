#!/bin/bash
# Tests the chat list in a throwaway Pi Roam on this Mac's own disk, in Chrome's engine and in Apple's.
#   test.sh                 every scenario
#   test.sh "7 line"        the scenarios whose name starts so
#   test.sh rules           only the rules, in under a second, with no Pi Roam started
#   test.sh install         install.sh, in a home folder of its own
#   test.sh tokens          every color and size against the design language's file
#   test.sh types           typecheck against the installed Pi Roam's types
# ENGINE=chrome or ENGINE=webkit runs one engine. SHOTS=<folder> keeps pictures. PI_ROAM_APP, CHROMIUM_BIN and TSC_BIN override the defaults below.
set -euo pipefail
umask 077

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
APP="${PI_ROAM_APP:-/Applications/Pi Roam.app}"
RUNTIME="$APP/Contents/Resources/runtime"
fail() { echo "$*" >&2; exit 1; }
[[ -d "$RUNTIME/pi-roam/node_modules" ]] || fail "Pi Roam isn't at $APP. Set PI_ROAM_APP."

# Keep these two lines apart: ../test-scripts.test.ts says why.
T="$(mktemp -d "${TMPDIR:-/tmp}/rbf-chat-list.XXXXXX")"
T="$(cd "${T:?}" && pwd -P)"
# Roam's terminals go on after Roam quits, and macOS has 511 for all programs together. Each one's `pi-env hold` has this run's home, and its shell is in a folder of this run.
end_terminals() {
  local shell holder of
  /usr/sbin/lsof -n -a -d cwd -Fpn 2>/dev/null | awk -v run="$T/" '/^p/ { pid = substr($0, 2) } /^n/ && index($0, run) == 2 { print pid }' | while read -r shell; do
    holder="$(ps -o ppid= -p "$shell" | tr -d ' ')" || continue
    of="$(ps eww -o command= -p "${holder:-0}")" || continue
    [[ "$of " != *"/pi-env hold "*" HOME=$T/home "* ]] || kill "$holder"
  done
}
finish() {
  end_terminals || true
  pkill -9 -f "$T" 2>/dev/null || true
  command rm -rf "$T"
}
trap finish EXIT
mkdir -p "$T/home" "$T/tmp" "$T/src"
ln -s "$RUNTIME/pi-roam/node_modules" "$T/node_modules"
echo '{ "type": "module" }' >"$T/package.json"
# Roam refuses plugin files from an external drive.
command cp -R "$HERE/" "$T/src/"
# Tom's other plugins, to run beside: the ones he has installed, or else this repo's.
mkdir "$T/others"
for name in ahead-rbf-ymd rbf-outie rbf-agy; do
  from="$HOME/.config/pi/plugins/$name"
  [[ -d "$from" ]] || from="$REPO/roam-plugins/${name#ahead-}"
  command cp -R "$from" "$T/others/$name"
done

if [[ "${1:-}" == types ]]; then
  TSC="${TSC_BIN:-$REPO/node_modules/typescript/bin/tsc}"
  if [[ ! -f "$TSC" ]]; then
    COMMON_GIT="$(git -C "$REPO" rev-parse --git-common-dir 2>/dev/null || true)"
    [[ -z "$COMMON_GIT" ]] || TSC="$(dirname "$COMMON_GIT")/node_modules/typescript/bin/tsc"
  fi
  [[ -f "$TSC" ]] || fail "No TypeScript at $TSC. Set TSC_BIN or install this repo's packages first."
  cd "$T/src"
  "$RUNTIME/node/bin/node" "$TSC" --noEmit -p . && echo "types: ok"
  exit
fi

TOKENS="$REPO/rb-drive/projects/v0.x/06_plan-execute/screen-designs/companion-design-briefs/00-style-tokens-roam.json"
if [[ "${1:-}" == rules || "${1:-}" == install || "${1:-}" == tokens ]]; then
  export TOKENS
  cd "$T/src"
  "$RUNTIME/node/bin/node" --disable-warning=ExperimentalWarning --test --test-reporter=spec "test/$1-test.ts"
  exit
fi

CHROMIUM="${CHROMIUM_BIN:-$(ls -d "$HOME"/Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell 2>/dev/null | tail -1)}"
[[ -x "$CHROMIUM" ]] || fail "No headless Chromium. Set CHROMIUM_BIN."

# Kept between runs: building it takes a while. The name says webkit, so heavy-run.py counts it.
WK="${TMPDIR:-/tmp}/rbf-chat-list-webkit-$(shasum "$HERE/test/webkit.swift" | cut -c1-12)"
if [[ ! -x "$WK" ]]; then
  xcrun swiftc -O "$HERE/test/webkit.swift" -o "$WK.$$"
  mv "$WK.$$" "$WK"
fi

cd "$T/src"
set +e
env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$T/home" TMPDIR="$T/tmp" LANG=en_US.UTF-8 \
  PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN="$CHROMIUM" WK_BIN="$WK" PI_ROAM_APP="$APP" \
  ENGINE="${ENGINE:-}" SHOTS="${SHOTS:-}" TOKENS="$TOKENS" \
  OTHERS="$T/others" \
  "$RUNTIME/node/bin/node" --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register \
  --test --test-force-exit --test-timeout=240000 --test-reporter=spec ${1:+--test-name-pattern="^$1"} \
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
