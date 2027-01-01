#!/bin/bash
# Puts the AGY plugin into Pi Roam, takes it out, or says what no longer matches this repo.
#   install.sh            copy it to ~/.config/pi/plugins/rbf-agy/
#   install.sh --check    name each installed file that differs, and a Roam or AGY version it wasn't tested with. Changes nothing; exits 1 if it names any
#   install.sh --remove   take out only what install.sh put there
# PI_ROAM_APP and RBF_AGY_BIN say where Roam and AGY are, when they aren't in their usual places.
set -euo pipefail

# The versions `test.sh` last passed with. Change them only after it passes again.
TESTED_ROAM="1.12.0 (202612251826)"
TESTED_AGY="1.6.3"

HERE="$(cd "$(dirname "$0")" && pwd)"
SHARED="$HERE/../../extensions/lib"
ROOT="$HOME/.config/pi/plugins"
DEST="$ROOT/rbf-agy"
OWN="plugin.json plugin.ts contract.ts messages.ts models.ts server.ts chat.ts turn.ts stored.ts waiting.ts worker.ts question-form.tsx question-form.module.css web.tsx web.module.css lib/agy-wire-log.ts"
PI_FILES="agy-native.ts agy-acp.ts agy-acp-session.ts agy-question.ts question-typed.ts agy-subagent-rows.ts agy-settings.ts"
FILES="$OWN"
for f in $PI_FILES; do FILES="$FILES lib/$f"; done

fail() { echo "$*" >&2; exit 1; }
source_of() { case " $PI_FILES " in *" ${1#lib/} "*) echo "$SHARED/${1#lib/}" ;; *) echo "$HERE/$1" ;; esac; }
is_ours() { [[ ! -L "$DEST" && ! -L "$DEST/lib" && -f "$DEST/plugin.json" ]] && grep -qF '"name": "rbf.agy"' "$DEST/plugin.json"; }
exists() { [[ -e "$1" || -L "$1" ]]; }
matches() { [[ ! -L "$DEST/$1" ]] && cmp -s "$(source_of "$1")" "$DEST/$1"; }
extras() {
  (cd "$DEST" && find . \( -type d ! -name . ! -path ./lib -o ! -type d ! -name .DS_Store \) -print) | sed 's|^\./||' | sort |
    while IFS= read -r f; do case " $FILES " in *" $f "*) ;; *) echo "$f" ;; esac; done
}

versions() {
  local app="${PI_ROAM_APP:-/Applications/Pi Roam.app}" agy="${RBF_AGY_BIN:-}" plist roam found bad=0
  plist="$app/Contents/Info.plist"
  roam="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist" 2>/dev/null) ($(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$plist" 2>/dev/null))" || roam="not found at $app"
  [[ -n "$agy" ]] || agy="$HOME/$(sed -n 's/^export const AGY_EXECUTABLE = join(homedir(), "\(.*\)");$/\1/p' "$SHARED/agy-native.ts")"
  found="$("$agy" --version 2>/dev/null </dev/null | head -1)" || true
  [[ -n "$found" ]] || found="not found at $agy"
  [[ "$roam" == "$TESTED_ROAM" ]] || { echo "VERSION  Roam is $roam. The plugin was last tested with $TESTED_ROAM"; bad=1; }
  [[ "$found" == "$TESTED_AGY" ]] || { echo "VERSION  AGY is $found. The plugin was last tested with $TESTED_AGY"; bad=1; }
  return $bad
}

install() {
  local f was
  if exists "$DEST" && ! is_ours; then fail "$DEST is there, but it isn't this plugin. Nothing was changed."; fi
  for f in $FILES; do [[ -f "$(source_of "$f")" ]] || fail "$(source_of "$f") is missing from the repo. Nothing was changed."; done
  for f in $FILES; do [[ ! -d "$DEST/$f" || -L "$DEST/$f" ]] || fail "$DEST/$f is a folder, not a file. Nothing was changed."; done
  mkdir -p "$DEST/lib"
  for f in $FILES; do
    was=""
    if ! matches "$f"; then
      if exists "$DEST/$f"; then was=" (replaced a different one)"; fi
      # Remove it first: cp onto a link would write to what it points at.
      command rm -f "$DEST/$f"
      command cp "$(source_of "$f")" "$DEST/$f"
      matches "$f" || fail "FAILED   $f"
    fi
    echo "ok       $f$was"
  done
  extras | sed 's/^/EXTRA    /; s/$/ is not from this repo. It was left there/'
  versions || true
  echo "Installed in $DEST. If Roam is open, press Apply on its Plugins page."
}

check() {
  local f bad=0 more
  exists "$DEST" || fail "Not installed: there is no $DEST"
  is_ours || fail "$DEST is there, but it isn't this plugin."
  for f in $FILES; do
    if ! exists "$DEST/$f"; then echo "MISSING  $f"; bad=1
    elif ! matches "$f"; then echo "DIFFERS  $f"; bad=1
    fi
  done
  more="$(extras)"
  [[ -z "$more" ]] || { sed 's/^/EXTRA    /' <<<"$more"; bad=1; }
  versions || bad=1
  [[ $bad == 0 ]] && echo "Everything matches: Roam $TESTED_ROAM, AGY $TESTED_AGY."
  return $bad
}

remove() {
  local f more
  exists "$DEST" || { echo "Not installed: there is no $DEST"; return 0; }
  is_ours || fail "$DEST is there, but it isn't this plugin. Nothing was removed."
  more="$(extras)"
  # Remove plugin.json last: is_ours needs it, so an interrupted remove can run again.
  for f in $FILES; do [[ "$f" == plugin.json ]] || command rm -f "$DEST/$f"; done
  command rm -f "$DEST/lib/.DS_Store" "$DEST/.DS_Store" "$DEST/plugin.json"
  if [[ -n "$more" ]]; then
    sed 's/^/LEFT     /' <<<"$more"
    fail "The plugin is out. These files in $DEST aren't from this repo, so they were left there."
  fi
  [[ ! -d "$DEST/lib" ]] || rmdir "$DEST/lib"
  rmdir "$DEST"
  echo "Removed $DEST. If Roam is open, press Apply on its Plugins page."
}

case "${1:-}" in
  "") install ;;
  --check) check ;;
  --remove) remove ;;
  *) fail "usage: install.sh [--check | --remove]" ;;
esac
