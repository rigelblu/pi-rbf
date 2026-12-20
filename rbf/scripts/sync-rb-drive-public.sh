#!/usr/bin/env bash
# Public rb-drive share wrapper (withholds .private, evidence, VCS, secrets) — delegates to prj-rb-drive's shared engine.
set -euo pipefail
script_dir="$(CDPATH="" cd -P -- "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
engine="${HOME}/.agents/skills/prj-rb-drive/scripts/sync-rb-drive.sh"
[ -x "$engine" ] || { echo "error: shared sync engine missing at $engine" >&2; exit 1; }
exec "$engine" --mode public --caller "$0" --from "$script_dir" ${1+"$@"}
