#!/bin/bash
# Puts the outie plugin into Pi Roam, takes it out, or says what no longer matches this repo.
#   install.sh            copy it to ~/.config/pi/plugins/rbf-outie/, and build the program that lets an agent look at its page
#   install.sh --check    name each installed file that differs, and a Roam version it wasn't tested with. Changes nothing; exits 1 if it names any
#   install.sh --remove   take out only what install.sh put there. Every page file stays, and so do Roam's three tables
# PI_ROAM_APP says where Roam is, when it isn't in its usual place.
set -euo pipefail

# Change this and "last tested with" in README.md only after `test.sh` passes again.
TESTED_ROAM="1.12.0 (202612251826)"

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HOME/.config/pi/plugins"
DEST="$ROOT/rbf-outie"
FILES="plugin.json devices.ts elsewhere.ts contract.ts messages.ts store.ts chat.ts commands.ts pages.ts inside.ts picture.ts picture.swift server.ts layer.ts keyboard.ts window-icon.ts web.tsx roam-cmux"
BUILT="picture"
# Keep the same as `NOTES` in server.ts and `notes` in roam-cmux.
NOTES="$HOME/.local/state/rbf-outie"

fail() { echo "$*" >&2; exit 1; }
exists() { [[ -e "$1" || -L "$1" ]]; }
is_ours() { [[ ! -L "$DEST" && -f "$DEST/plugin.json" ]] && grep -qF '"name": "rbf.outie"' "$DEST/plugin.json"; }
matches() { [[ ! -L "$DEST/$1" ]] && cmp -s "$HERE/$1" "$DEST/$1"; }
is_built() { [[ -x "$DEST/$BUILT" && ! "$DEST/picture.swift" -nt "$DEST/$BUILT" ]]; }
extras() {
  (cd "$DEST" && find . -mindepth 1 -maxdepth 1 ! -name .DS_Store -print) | sed 's|^\./||' | sort |
    while IFS= read -r f; do case " $FILES $BUILT " in *" $f "*) ;; *) echo "$f" ;; esac; done
}

version() {
  local plist="${PI_ROAM_APP:-/Applications/Pi Roam.app}/Contents/Info.plist" roam
  roam="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist" 2>/dev/null) ($(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$plist" 2>/dev/null))" || roam="not found: no $plist"
  [[ "$roam" == "$TESTED_ROAM" ]] || { echo "VERSION  Roam is $roam. The plugin was last tested with $TESTED_ROAM"; return 1; }
}

build() {
  if is_built; then echo "ok       $BUILT"; return; fi
  if ! xcrun --find swiftc >/dev/null 2>&1; then
    echo "MISSING  $BUILT: Apple's command line tools aren't here. Run \`xcode-select --install\`, then this again. The outie works without it, but no agent can look at its page"
    return
  fi
  if xcrun swiftc -O "$DEST/picture.swift" -o "$DEST/$BUILT.new" 2>"$DEST/$BUILT.log"; then
    command mv -f "$DEST/$BUILT.new" "$DEST/$BUILT"
    command rm -f "$DEST/$BUILT.log"
    echo "ok       $BUILT (built)"
  else
    sed 's/^/         /' "$DEST/$BUILT.log"
    command rm -f "$DEST/$BUILT.log" "$DEST/$BUILT.new"
    echo "FAILED   $BUILT didn't build. The outie works without it, but no agent can look at its page"
  fi
}

install() {
  local f was
  if exists "$DEST" && ! is_ours; then fail "$DEST is there, but it isn't this plugin. Nothing was changed."; fi
  for f in $FILES; do [[ -f "$HERE/$f" ]] || fail "$HERE/$f is missing from the repo. Nothing was changed."; done
  for f in $FILES; do [[ ! -d "$DEST/$f" || -L "$DEST/$f" ]] || fail "$DEST/$f is a folder, not a file. Nothing was changed."; done
  mkdir -p "$DEST"
  for f in $FILES; do
    was=""
    if ! matches "$f"; then
      if exists "$DEST/$f"; then was=" (replaced a different one)"; fi
      # Put it in place at once: an agent may run roam-cmux meanwhile.
      command cp "$HERE/$f" "$DEST/.$f.new"
      if [[ "$f" == roam-cmux ]]; then chmod +x "$DEST/.$f.new"; fi
      /bin/mv -hf "$DEST/.$f.new" "$DEST/$f"
      matches "$f" || fail "FAILED   $f"
    fi
    echo "ok       $f$was"
  done
  chmod +x "$DEST/roam-cmux"
  build
  extras | sed 's/^/EXTRA    /; s/$/ is not from this repo. It was left there/'
  version || true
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
  [[ -x "$DEST/roam-cmux" ]] || { echo "DIFFERS  roam-cmux can't be run"; bad=1; }
  is_built || { echo "MISSING  $BUILT, or it's older than picture.swift: run install.sh again"; bad=1; }
  more="$(extras)"
  [[ -z "$more" ]] || { sed 's/^/EXTRA    /' <<<"$more"; bad=1; }
  version || bad=1
  [[ $bad == 0 ]] && echo "Everything matches: Roam $TESTED_ROAM."
  return $bad
}

remove() {
  local f more
  exists "$DEST" || { echo "Not installed: there is no $DEST"; return 0; }
  is_ours || fail "$DEST is there, but it isn't this plugin. Nothing was removed."
  more="$(extras)"
  # Remove plugin.json last: is_ours needs it, so an interrupted remove can run again.
  for f in $FILES $BUILT; do [[ "$f" == plugin.json ]] || command rm -f "$DEST/$f"; done
  command rm -f "$DEST/.DS_Store" "$DEST/plugin.json" "$NOTES"/[0-9]*.json
  rmdir "$NOTES" 2>/dev/null || true
  if [[ -n "$more" ]]; then
    sed 's/^/LEFT     /' <<<"$more"
    fail "The plugin is out. These files in $DEST aren't from this repo, so they were left there."
  fi
  rmdir "$DEST"
  echo "Removed $DEST. If Roam is open, press Apply on its Plugins page."
}

case "${1:-}" in
  "") install ;;
  --check) check ;;
  --remove) remove ;;
  *) fail "usage: install.sh [--check | --remove]" ;;
esac
