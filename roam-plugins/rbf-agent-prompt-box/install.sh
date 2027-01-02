#!/bin/bash
# Puts the agent prompt box into Pi Roam, takes it out, or checks what no longer matches this repo.
#   install.sh            copy it to ~/.config/pi/plugins/ahead-rbf-agent-prompt-box/
#   install.sh --check    verify installed files, permissions, duplicates, and tested Roam version; exits 1 on mismatch
#   install.sh --remove   remove only what install.sh put there
# A file there that isn't this repo's, such as one he changed, is copied to ~/.config/pi/plugins-backup/ first.
# PI_ROAM_APP overrides /Applications/Pi Roam.app.
set -euo pipefail
umask 077

# Keep in sync with roam-plugins/rbf-agent-prompt-box/README.md after test.sh passes on a new Roam.
TESTED_ROAM="1.12.0 (202612251826)"

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HOME/.config/pi/plugins"
DEST="$ROOT/ahead-rbf-agent-prompt-box"
BACKUPS="$HOME/.config/pi/plugins-backup"
BACKUP=""
FILES=(plugin.json plugin.ts enter.ts icons.tsx stop.tsx working.ts command-color.tsx command-rules.ts figures.tsx figure-rules.ts figure-settings.tsx login.ts use-login.ts server.ts pictures.tsx picture-rules.ts small-picture.ts where.tsx fit.ts safe.tsx web.tsx web.module.css LICENSE-hugeicons.md)

STAGE=""
TMP_FILE=""
cleanup() {
  [[ -z "$STAGE" ]] || command rm -rf "$STAGE"
  [[ -z "$TMP_FILE" ]] || command rm -f "$TMP_FILE"
  STAGE=""
  TMP_FILE=""
}
trap cleanup EXIT
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

fail() { echo "$*" >&2; exit 1; }
exists() { [[ -e "$1" || -L "$1" ]]; }
matches() { [[ -f "$DEST/$1" && ! -L "$DEST/$1" ]] && cmp -s "$HERE/$1" "$DEST/$1"; }

# Copies an installed file that differs from this repo's out of harm's way, and says where. An older install differs too.
keep_changed() {
  local f="$1"
  exists "$DEST/$f" || return 0
  ! matches "$f" || return 0
  if [[ -z "$BACKUP" ]]; then
    mkdir -p "$BACKUPS"
    BACKUP="$(mktemp -d "$BACKUPS/ahead-rbf-agent-prompt-box-$(date +%Y-%m-%d-%H%M%S).XXXXXX")"
  fi
  command cp -pP "$DEST/$f" "$BACKUP/$f"
  echo "KEPT     $f was different. A copy is in $BACKUP"
}

check_root_dir() {
  local suffix="$1"
  [[ ! -L "$ROOT" ]] || fail "$ROOT is a symlink. $suffix"
  [[ ! -e "$ROOT" || -d "$ROOT" ]] || fail "$ROOT is not a folder. $suffix"
}

is_known_file() {
  local k
  for k in "${FILES[@]}"; do
    [[ "$1" == "$k" ]] && return 0
  done
  return 1
}

has_our_name() {
  python3 -c 'import json, sys
try:
    d = json.load(open(sys.argv[1]))
    sys.exit(0 if isinstance(d, dict) and d.get("name") == "rbf.agent-prompt-box" else 1)
except Exception:
    sys.exit(1)' "$1"
}

is_ours() {
  local d="$1"
  [[ -d "$d" && ! -L "$d" && -f "$d/plugin.json" && ! -L "$d/plugin.json" ]] && has_our_name "$d/plugin.json"
}

check_duplicates() {
  local entry base bad=0
  [[ -d "$ROOT" && ! -L "$ROOT" ]] || return 0
  for entry in "$ROOT"/*; do
    [[ -e "$entry" || -L "$entry" ]] || continue
    base="$(basename "$entry")"
    [[ "$base" != "ahead-rbf-agent-prompt-box" ]] || continue
    if [[ -d "$entry" && -f "$entry/plugin.json" ]] && has_our_name "$entry/plugin.json"; then
      echo "DUPLICATE $entry"
      bad=1
    fi
  done
  return $bad
}

extras() {
  local f
  (cd "$DEST" && find . \( -type d ! -name . -o ! -type d ! -name .DS_Store \) -print) | sed 's|^\./||' | sort |
    while IFS= read -r f; do
      is_known_file "$f" || echo "$f"
    done
}

versions() {
  local app="${PI_ROAM_APP:-/Applications/Pi Roam.app}" plist short build roam
  plist="$app/Contents/Info.plist"
  if short="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist" 2>/dev/null)" &&
     build="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$plist" 2>/dev/null)"; then
    roam="$short ($build)"
  else
    roam="not found at $app"
  fi
  if [[ "$roam" != "$TESTED_ROAM" ]]; then
    echo "VERSION  Roam is $roam. The plugin was last tested with $TESTED_ROAM"
    return 1
  fi
  return 0
}

check_mode() {
  local path="$1" label="$2" mode
  mode="$(stat -f '%Lp' "$path")"
  if (( (8#$mode & 022) != 0 )); then
    echo "PERMS    $label is group/world-writable ($mode)"
    return 1
  fi
  return 0
}

install_file_atomic() {
  local f="$1"
  if ! matches "$f"; then
    keep_changed "$f"
    # Stage outside $DEST on the same filesystem so an interrupted upgrade never leaves EXTRA files inside $DEST.
    TMP_FILE="$(mktemp "$ROOT/.ahead-rbf-agent-prompt-box-$f.tmp.XXXXXX")"
    command cp "$HERE/$f" "$TMP_FILE"
    chmod 600 "$TMP_FILE"
    cmp -s "$HERE/$f" "$TMP_FILE" || fail "FAILED   $f"
    command mv -f "$TMP_FILE" "$DEST/$f"
    TMP_FILE=""
    matches "$f" || fail "FAILED   $f"
  else
    chmod 600 "$DEST/$f"
  fi
  echo "ok       $f"
}

install() {
  local f first=0 app="${PI_ROAM_APP:-/Applications/Pi Roam.app}"
  check_root_dir "Nothing was changed."
  check_duplicates || fail "Duplicate rbf.agent-prompt-box plugin found. Nothing was changed."
  for f in "${FILES[@]}"; do
    [[ -f "$HERE/$f" ]] || fail "$HERE/$f is missing from the repo. Nothing was changed."
  done
  if ! exists "$DEST"; then
    first=1
    mkdir -p "$ROOT"
    # Stage into a dot-prefixed sibling dir (skipped by Pi Roam discovery) then rename atomically into place.
    STAGE="$(mktemp -d "$ROOT/.ahead-rbf-agent-prompt-box.tmp.XXXXXX")"
    chmod 700 "$STAGE"
    for f in "${FILES[@]}"; do
      command cp "$HERE/$f" "$STAGE/$f"
      chmod 600 "$STAGE/$f"
      cmp -s "$HERE/$f" "$STAGE/$f" || fail "FAILED   $f"
    done
    command mv "$STAGE" "$DEST"
    STAGE=""
    for f in "${FILES[@]}"; do
      echo "ok       $f"
    done
  else
    if ! is_ours "$DEST"; then
      fail "$DEST is there, but it isn't a valid rbf.agent-prompt-box install (missing or foreign plugin.json). Inspect $DEST, remove it if it's a leftover broken folder, and re-run install.sh. Nothing was changed."
    fi
    for f in "${FILES[@]}"; do
      [[ ! -d "$DEST/$f" || -L "$DEST/$f" ]] || fail "$DEST/$f is a folder, not a file. Nothing was changed."
    done
    chmod 700 "$DEST"
    # Update non-manifest files before plugin.json so is_ours stays valid if interrupted.
    for f in "${FILES[@]}"; do
      [[ "$f" == plugin.json ]] || install_file_atomic "$f"
    done
    install_file_atomic plugin.json
  fi
  extras | sed 's/^/EXTRA    /; s/$/ is not from this repo. It was left there/'
  versions || true
  echo "Installed in $DEST. If Roam is open, press Apply on its Plugins page."
  if [[ "$first" == 1 ]]; then
    echo "Roam doesn't notice a new plugin while it runs. If Apply doesn't show, run:"
    echo "  \"$app/Contents/Resources/runtime/node/bin/node\" \"$app/Contents/Resources/runtime/pi-roam/node_modules/@earendil-works/pi-roam/dist/pi-roam.js\" apply"
  fi
}

check() {
  local f bad=0 more
  check_root_dir "Cannot check."
  exists "$DEST" || fail "Not installed: there is no $DEST"
  is_ours "$DEST" || fail "$DEST is there, but it isn't a valid rbf.agent-prompt-box install."
  check_duplicates || bad=1
  check_mode "$DEST" "$DEST" || bad=1
  for f in "${FILES[@]}"; do
    if ! exists "$DEST/$f"; then
      echo "MISSING  $f"
      bad=1
    elif [[ -d "$DEST/$f" && ! -L "$DEST/$f" ]]; then
      echo "DIFFERS  $f (is a folder)"
      bad=1
    elif ! matches "$f"; then
      echo "DIFFERS  $f"
      bad=1
    else
      check_mode "$DEST/$f" "$f" || bad=1
    fi
  done
  more="$(extras)"
  [[ -z "$more" ]] || { sed 's/^/EXTRA    /' <<<"$more"; bad=1; }
  versions || bad=1
  [[ $bad == 0 ]] && echo "Everything matches: Roam $TESTED_ROAM."
  return $bad
}

remove() {
  local f more
  check_root_dir "Nothing was removed."
  exists "$DEST" || { echo "Not installed: there is no $DEST"; return 0; }
  is_ours "$DEST" || fail "$DEST is there, but it isn't a valid rbf.agent-prompt-box install. Inspect $DEST and remove it manually if needed. Nothing was removed."
  for f in "${FILES[@]}"; do
    [[ ! -d "$DEST/$f" || -L "$DEST/$f" ]] || fail "$DEST/$f is a folder, not a file. Move or remove it manually and re-run install.sh --remove. Nothing was removed."
  done
  more="$(extras)"
  for f in "${FILES[@]}"; do keep_changed "$f"; done
  # Remove plugin.json last: is_ours needs it so an interrupted remove can resume.
  for f in "${FILES[@]}"; do
    [[ "$f" == plugin.json ]] || command rm -f "$DEST/$f"
  done
  command rm -f "$DEST/.DS_Store" "$DEST/plugin.json"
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
