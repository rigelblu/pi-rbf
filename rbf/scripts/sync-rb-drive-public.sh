#!/usr/bin/env bash

# Publish this project's rb-drive CONTENTS into a public share (.rb-drive-public-share/)
# with rsync, withholding VCS internals and credential-shaped files so no secret can ride
# along to a public folder, every folder marked private, and every evidence-* folder.
# Documents are shared deliberately; secrets, private folders and evidence are withheld.
# The destination must be a pre-created symlink to your public share location.
#
# Mark a folder private by putting an empty file named .private in it:
#   touch rb-drive/projects/v0.x/research/tom-notes/.private
# The folder and everything under it stay out of the share, and a copy an earlier sync
# already published is removed on the next run.
#
# For a private, secrets-and-all backup instead, use sync-rb-drive.sh.

set -euo pipefail

# Walk up from the script to the product root — the first ancestor holding rb-drive.
# This works at any nesting depth, so the script needs no per-project path tweaks.
find_product_root() {
  local dir="$1"
  while :; do
    [ -e "$dir/rb-drive" ] && { printf '%s\n' "$dir"; return 0; }
    [ "$dir" = "/" ] && return 1
    dir="$(dirname "$dir")"
  done
}

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
product_root="$(find_product_root "$script_dir")" \
  || { echo "error: no rb-drive found in any directory above $script_dir" >&2; exit 1; }
cd "$product_root"

# Cap how many files a single mirror may delete, as a backstop against a runaway
# --delete. Raise it for a legitimately large cleanup: RB_DRIVE_MAX_DELETE=500 ...
max_delete="${RB_DRIVE_MAX_DELETE:-100}"

usage() {
  cat <<'USAGE'
Usage: rbf/scripts/sync-rb-drive-public.sh [--dry-run]

Publish rb-drive contents (agents/, projects/) into .rb-drive-public-share/ with rsync.
VCS internals, credential-shaped files, evidence-* folders and folders holding a .private
file are excluded, and removed from the share if an earlier sync published them;
documents are shared deliberately.

Options:
  -n, --dry-run  Show what rsync would change, without writing or deleting.
  -h, --help     Show this help.

Environment:
  RB_DRIVE_MAX_DELETE  Max files the mirror may delete (default: 100).
USAGE
}

fail() {
  echo "error: $*" >&2
  exit 1
}

dry_run=false
for arg in "$@"; do
  case "$arg" in
    -n|--dry-run) dry_run=true ;;
    -h|--help) usage; exit 0 ;;
    *) fail "unknown argument: $arg" ;;
  esac
done

# A real rb-drive store always contains projects/. Without this guard an empty or
# half-built source (e.g. a freshly re-created symlink before data syncs back) would
# make rsync --delete wipe the entire destination share.
[ -d "${product_root}/rb-drive/projects" ] \
  || fail "rb-drive/projects not found — refusing to mirror a missing or empty source with --delete"

# -L dereferences symlinks so the share holds real files; --delete mirrors the source
# exactly; --max-delete is the runaway-deletion backstop to the sentinel above.
# The array stays non-empty so "${rsync_opts[@]}" is safe under set -u on bash 3.2.
rsync_opts=(-avL --delete "--max-delete=${max_delete}")
if [ "$dry_run" = true ]; then
  rsync_opts+=(--dry-run)
fi

# Patterns withheld from the public share: VCS internals plus credential-shaped files,
# so a stray secret in rb-drive can never ride along to a public folder, and evidence
# folders. Documents are never withheld — content is shared deliberately.
public_excludes=(
  --exclude='.git' --exclude='.jj'
  --exclude='.env*' --exclude='.netrc'
  --exclude='*.pem' --exclude='*.key' --exclude='*.p12' --exclude='*.pfx'
  --exclude='id_rsa*' --exclude='id_dsa*' --exclude='id_ecdsa*' --exclude='id_ed25519*'
  --exclude='*credential*' --exclude='*.keychain*'
  # Evidence folders (06_plan-execute/evidence-<id>/): screenshots, logs and transcripts
  # kept as proof, not written to be shared.
  --exclude='evidence-*/'
)
rsync_opts+=("${public_excludes[@]}")

# Trailing slash on src: rsync copies the CONTENTS, so agents/ and projects/ land directly
# at the share root (no rb-drive/ level) for easy public browsing.
dest="${product_root}/.rb-drive-public-share/"
src="${product_root}/rb-drive/"

# Symlink loops: -L follows symlinks, so a link that points at the folder holding it, or at
# any folder above it, makes rsync copy that folder into itself, one level per pass, without
# bound. --max-delete can't catch it: it guards deletions, and this only adds. On 2026-09-18
# a link back to the store made ~30 levels and 12 GB from a 381 MB store (cmux-rbf's private
# mirror). Here a loop would also publish private folders under looped paths, which the
# anchored .private excludes below don't match. Not checked: links inside a folder that is
# itself reached through a link, and two links that point at each other.
src_real="$(cd "${src%/}" && pwd -P)"
loop=""
while IFS= read -r link; do
  [ -n "$link" ] || continue
  link_dir="$(cd "$(dirname "$link")" 2>/dev/null && pwd -P)" || continue
  target="$(cd "$link_dir" 2>/dev/null && cd "$(readlink "$link")" 2>/dev/null && pwd -P)" || continue
  # A loop: the target is the link's own folder, or a folder above it.
  if [ "$link_dir" = "$target" ] || [ "${link_dir#"$target"/}" != "$link_dir" ]; then
    loop="${loop}  ${link} -> ${target}
"
  fi
done < <(find -H "$src_real" -type l 2>/dev/null)
[ -z "$loop" ] || fail "a symlink loops back on itself — rsync -L would copy it forever:
${loop}Remove the link (plain rm is interactive here, use rm -f) and re-run."

# Folders marked private: each one holding a .private file is excluded, anchored at the
# share root. find -L follows symlinks the way rsync -L does, so a private folder reached
# through a link is still found. If the search fails, refuse to publish: a folder we
# couldn't check might be private.
markers="$(find -L "${src%/}" -name .private -type f)" \
  || fail "couldn't search rb-drive for .private marks — refusing to publish what might be private"
while IFS= read -r marker; do
  [ -n "$marker" ] || continue
  rel="${marker#"${src%/}/"}"
  rel="${rel%/.private}"
  [ "$rel" != ".private" ] || fail "rb-drive itself is marked private (${marker}) — nothing to publish"
  echo "withheld, marked private: ${rel}/"
  rsync_opts+=("--exclude=/${rel}/")
done <<< "$markers"

# Also delete excluded paths already in the share, so a folder marked private after it was
# published, or a secret that slipped in before its pattern existed, leaves on the next run.
rsync_opts+=(--delete-excluded)

# Require the destination to be a pre-created symlink (to the public share folder); otherwise
# rsync would silently mirror into a local, gitignored dir that never reaches the share.
[ -L "${dest%/}" ] || fail "${dest%/} is not a symlink — point it at your public share folder before syncing"

rsync "${rsync_opts[@]}" "$src" "$dest"
