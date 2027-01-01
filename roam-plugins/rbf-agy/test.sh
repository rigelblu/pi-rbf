#!/bin/bash
# Tests the plugin in a throwaway Pi Roam, built from the installed app, with a throwaway home and a scripted AGY.
#   test.sh                    every scenario
#   test.sh "1 first screen"   the scenarios whose name starts so
#   test.sh types              the typecheck, against the installed Roam's types
# "2 models: real" runs the real agy models. "22 real agy, no prompt" runs the real agy acp, and only when it's asked for by that name.
# PI_ROAM_APP, CHROMIUM_BIN and SHOTS (a folder for pictures) override the defaults below.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
APP="${PI_ROAM_APP:-/Applications/Pi Roam.app}"
RUNTIME="$APP/Contents/Resources/runtime"
fail() { echo "$*" >&2; exit 1; }
[[ -d "$RUNTIME/pi-roam/node_modules" ]] || fail "Pi Roam isn't at $APP. Set PI_ROAM_APP."

# Keep these two lines apart: ../test-scripts.test.ts says why.
T="$(mktemp -d "${TMPDIR:-/tmp}/rbf-agy.XXXXXX")"
T="$(cd "${T:?}" && pwd -P)"
trap 'pkill -9 -f "$T" || true; command rm -rf "$T"' EXIT
mkdir "$T/home" "$T/tmp"
ln -s "$RUNTIME/pi-roam/node_modules" "$T/node_modules"
echo '{ "type": "module" }' >"$T/package.json"
HOME="$T/home" RBF_AGY_BIN=/usr/bin/false bash "$HERE/install.sh" >"$T/install.txt" 2>&1 || { cat "$T/install.txt"; fail "install.sh failed"; }
PLUGIN="$T/home/.config/pi/plugins/rbf-agy"
command cp -R "$HERE/test" "$HERE/tsconfig.json" "$PLUGIN/"

if [[ "${1:-}" == types ]]; then
  TSC="$REPO/node_modules/typescript/bin/tsc"
  [[ -f "$TSC" ]] || fail "No TypeScript at $TSC. Install this repo's packages first."
  cd "$PLUGIN"
  "$RUNTIME/node/bin/node" "$TSC" --noEmit -p . && echo "types: ok"
  exit
fi

CHROMIUM="${CHROMIUM_BIN:-$(ls -d "$HOME"/Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell 2>/dev/null | tail -1)}"
[[ -x "$CHROMIUM" ]] || fail "No headless Chromium. Set CHROMIUM_BIN."
SHOTS="${SHOTS:-${TMPDIR:-/tmp}/rbf-agy-shots}"
mkdir -p "$SHOTS"
# Pass only models through, so no test can send the real AGY a prompt. Run it in the real home: AGY is signed in only there.
REAL="$(sed -n 's/^export const AGY_EXECUTABLE = join(homedir(), "\(.*\)");$/\1/p' "$PLUGIN/lib/agy-native.ts")"
[[ -n "$REAL" ]] || fail "Can't read AGY's place from AGY_EXECUTABLE in agy-native.ts."
REAL="$HOME/$REAL"
printf '#!/bin/bash\n[[ "$*" == models ]] || exit 64\nHOME=%q exec %q models\n' "$HOME" "$REAL" >"$T/agy-models"
printf '#!/bin/bash\nexec %q %q %q %q\n' "$RUNTIME/node/bin/node" "$PLUGIN/test/no-prompt.cjs" "$REAL" "$HOME" >"$T/agy-no-prompt"
chmod +x "$T/agy-models" "$T/agy-no-prompt"

cd "$PLUGIN"
TESTS=(test/*-test.ts)
[[ "${1:-}" != 22* ]] || TESTS=(test/real-agy.ts)
set +e
# Name test files -test.ts, not .test.ts: this repo's vitest would pick those up, and it has no Roam to run them in.
env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$T/home" TMPDIR="$T/tmp" LANG=en_US.UTF-8 \
  PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN="$CHROMIUM" PI_ROAM_SHOTS="$SHOTS/" \
  AGY_REAL_MODELS="$T/agy-models" AGY_REAL_NO_PROMPT="$T/agy-no-prompt" AGY_REPO="$REPO" AGY_ROAM_APP="$APP" \
  "$RUNTIME/node/bin/node" --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register \
  --test --test-force-exit --test-timeout=60000 --test-reporter=spec ${1:+--test-name-pattern="^$1"} "${TESTS[@]}" 2>&1 | tee "$T/out.txt"
code=${PIPESTATUS[0]}
set -e
# Check the output too: Node exits 0 when a test is skipped or the name matches none, and prints a ✔ for each file with no match.
# Not `grep -q`: it stops at the first match, and pipefail then takes the cut-off grep before it for a failure.
grep '^ *[✔✖] ' "$T/out.txt" | grep -Ev -- '(-test|/real-agy)\.ts \(' | grep -E "^ *✔ (${1:-.})" >/dev/null || fail "No test passed for \"${1:-}\"."
grep -Eq '^ℹ skipped 0' "$T/out.txt" || fail "Some tests were skipped."
! grep -q "log-marker-21" "$T/out.txt" || fail "A log holds chat text."
for _ in {1..20}; do pgrep -f "$T" >/dev/null || break; sleep 0.25; done
! pgrep -fl "$T" || fail "These are still running."
echo "Pictures, if any: $SHOTS"
exit "$code"
