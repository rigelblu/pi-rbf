#!/bin/bash
# Tests the plugin in a throwaway Pi Roam, built from the installed app, with a throwaway home, a posts folder of its own and a scripted AGY. It looks at each
# page in headless Chrome and in a WebKit window nobody sees, because the Mac app is WebKit.
#   test.sh                 every scenario, one at a time
#   test.sh "5 typing"      the scenarios whose name starts so
#   test.sh types           the typecheck, against the installed Roam's types
# "25 locked" waits until the screen is locked, so it runs only when it's asked for by that name.
# PI_ROAM_APP, CHROMIUM_BIN, OUTIE_SKILLS (the folder with the two outie skills) and SHOTS (a folder for pictures) override the defaults below.
# The braces make bash read the whole script first. Without them, when the disk it's on drops off during a run, bash stops at the next line and exits 0.
{
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
APP="${PI_ROAM_APP:-/Applications/Pi Roam.app}"
RUNTIME="$APP/Contents/Resources/runtime"
SKILLS="${OUTIE_SKILLS:-$HOME/.agents/skills}"
NAME="${1:-}"
fail() { echo "$*" >&2; exit 1; }
[[ -d "$RUNTIME/pi-roam/node_modules" ]] || fail "Pi Roam isn't at $APP. Set PI_ROAM_APP."

# Keep these two lines apart: ../test-scripts.test.ts says why.
T="$(mktemp -d "${TMPDIR:-/tmp}/rbf-outie.XXXXXX")"
T="$(cd "${T:?}" && pwd -P)"
RUN=""
WEBKIT=""
# Roam's terminals go on after Roam quits, and macOS has 511 for all programs together. Each one's `pi-env hold` has this run's home, and its shell is in a folder of this run.
end_terminals() {
  local shell holder of
  /usr/sbin/lsof -n -a -d cwd -Fpn 2>/dev/null | awk -v run="$T/" '/^p/ { pid = substr($0, 2) } /^n/ && index($0, run) == 2 { print pid }' | while read -r shell; do
    holder="$(ps -o ppid= -p "$shell" | tr -d ' ')"
    of="$(ps eww -o command= -p "${holder:-0}")"
    [[ "$of " != *"/pi-env hold "*" HOME=$T/home "* ]] || kill "$holder"
  done
}
finish() {
  [[ -z "$RUN" ]] || kill -TERM -- "-$RUN" 2>/dev/null || true
  end_terminals || true
  [[ ! -d "$T/home" ]] || command rm -rf "$T"
  # Take away the folder WebKit leaves in the real home for each program that saved a store. `rmdir` leaves it while a store is still in it.
  [[ -z "$WEBKIT" ]] || rmdir "$HOME/Library/WebKit/$(basename "$WEBKIT")"/{WebsiteDataStore,} 2>/dev/null || true
}
mkdir "$T/home" "$T/tmp"
trap finish EXIT
ln -s "$RUNTIME/pi-roam/node_modules" "$T/node_modules"
echo '{ "type": "module" }' >"$T/package.json"
for plugin in rbf-agy rbf-outie; do
  HOME="$T/home" RBF_AGY_BIN=/usr/bin/false bash "$HERE/../$plugin/install.sh" >"$T/$plugin.txt" 2>&1 || { cat "$T/$plugin.txt"; fail "$plugin's install.sh failed"; }
  command cp -R "$HERE/../$plugin/test" "$HERE/../$plugin/tsconfig.json" "$T/home/.config/pi/plugins/$plugin/"
done
PLUGIN="$T/home/.config/pi/plugins/rbf-outie"
cd "$PLUGIN"

if [[ "$NAME" == types ]]; then
  TSC="$REPO/node_modules/typescript/bin/tsc"
  [[ -f "$TSC" ]] || TSC="${TSC_BIN:-}"
  [[ -f "$TSC" ]] || fail "No TypeScript. Install this repo's packages first, or set TSC_BIN."
  "$RUNTIME/node/bin/node" "$TSC" --noEmit -p . && echo "types: ok"
  exit
fi

CHROMIUM="${CHROMIUM_BIN:-/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta}"
command -v ffmpeg >/dev/null || PATH="$HOME/homebrew/bin:/opt/homebrew/bin:$PATH"
command -v ffmpeg >/dev/null || fail "No ffmpeg: some scenarios make a film or read one."
[[ -x "$CHROMIUM" ]] || fail "No Chrome. Set CHROMIUM_BIN. Version 161 or later: 143 lets a page inside another take the keyboard by script."
for file in pi-agent-outie/scripts/outie.py cmux-agent-pane/scripts/pane.py; do [[ -f "$SKILLS/$file" ]] || fail "No $file in $SKILLS. Set OUTIE_SKILLS."; done
SHOTS="${SHOTS:-${TMPDIR:-/tmp}/rbf-outie-shots}"
mkdir -p "$SHOTS"
WEBKIT="${TMPDIR:-/tmp}/rbf-outie-webkit-$(shasum "$PLUGIN/test/webkit.swift" | cut -c1-12)"
[[ -x "$WEBKIT" ]] || { echo "Building the WebKit window..."; xcrun swiftc -O "$PLUGIN/test/webkit.swift" -o "$WEBKIT.$$" 2>"$T/webkit.txt" && mv "$WEBKIT.$$" "$WEBKIT" || { cat "$T/webkit.txt"; fail "The WebKit window didn't build."; }; }
mkdir "$T/skills"
command cp -R "$SKILLS/pi-agent-outie" "$SKILLS/cmux-agent-pane" "$T/skills/"
PYTHON="$(command -v python3)"

FILES=()
for file in test/*-test.ts; do
  case "$file" in *real-agent-test.ts) [[ "$NAME" == 28* ]] || continue ;; *locked-test.ts) [[ "$NAME" == 25* ]] || continue ;; esac
  if [[ -z "$NAME" ]] || grep -qF "scenario(\"$NAME" "$file"; then FILES+=("$file"); fi
done
[[ ${#FILES[@]} -gt 0 ]] || fail "No scenario starts with \"$NAME\"."
set +e
set -m
# Name test files -test.ts, not .test.ts: this repo's vitest would pick those up, and it has no Roam to run them in.
env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$T/home" TMPDIR="$T/tmp" LANG=en_US.UTF-8 \
  PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN="$CHROMIUM" PI_ROAM_SHOTS="$SHOTS/" AGY_REPO="$REPO" AGY_ROAM_APP="$APP" \
  OUTIE_WEBKIT="$WEBKIT" OUTIE_SKILLS="$T/skills" OUTIE_PYTHON="$PYTHON" OUTIE_SHOTS="$SHOTS" OUTIE_FFMPEG="$(command -v ffmpeg)" OUTIE_WAIT="${OUTIE_WAIT:-10}" \
  "$RUNTIME/node/bin/node" --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register \
  --test --test-force-exit --test-concurrency=1 --test-timeout="${TEST_MS:-1200000}" --test-reporter=spec ${NAME:+--test-name-pattern="^$NAME"} "${FILES[@]}" > >(tee "$T/out.txt") 2>&1 &
RUN=$!
set +m
wait "$RUN"
code=$?
# Wait for tee's last lines: the checks below read its file.
sleep 0.5
set -e
# Check the output too: Node exits 0 when a test is skipped or the name matches none, and prints a ✔ for each file with no match.
# Not `grep -q`: it stops at the first match, and pipefail then takes the cut-off grep before it for a failure.
grep '^ *[✔✖] ' "$T/out.txt" | grep -Ev -- '-test\.ts \(' | grep -E "^ *✔ (${NAME:-.})" >/dev/null || fail "No test passed for \"$NAME\"."
grep -Eq '^ℹ skipped 0' "$T/out.txt" || fail "Some tests were skipped."
! grep -q "outie-marker-23" "$T/out.txt" || fail "A log holds a post's words."
! { [[ -s "$T/tmp/keys.txt" ]] && grep -qFf "$T/tmp/keys.txt" "$T/out.txt"; } || fail "A log holds the key in a post's address."
for _ in {1..80}; do pgrep -f "$T" >/dev/null || break; sleep 0.25; done
! pgrep -fl "$T" || fail "These are still running."
echo "Pictures, if any: $SHOTS"
exit "$code"
}
