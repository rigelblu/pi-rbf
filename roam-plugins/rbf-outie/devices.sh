#!/bin/bash
# Lets your own devices open this Mac's Pi Roam and its agents' pages, over your private network (Tailscale). Nobody else's, and never the internet.
#   devices.sh on       adds twelve addresses to Tailscale on this Mac, and tells the plugin whose devices may ask. It says what it adds, and asks first
#   devices.sh off      takes both away again
#   devices.sh status   says on, off, or what's wrong
# It never touches anything else you share in Tailscale, so it never uses `tailscale serve reset`. The port numbers are in devices.ts too: keep both the same.
# The braces make bash read the whole script first, in case the disk it's on drops off.
{
set -uo pipefail
# Where words go, also when ⌃C comes in the middle of a line that hides its errors.
exec 3>&2
TS="${TAILSCALE:-$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)}"
FILE="${PI_DATA:-$HOME/.config/pi/server/default}/rbf.outie.json"
PORT_FILE="${PI_PORT_FILE:-$HOME/Library/Application Support/Pi/pis/default/port.json}"
HERE=48444
TO="http://127.0.0.1:$HERE"
OURS=(48440 48445 {48450..48459})
WAIT="${PI_WAIT:-10}" # seconds the plugin has to hear of a change
SILENT="Tailscale didn't answer"
DEAF="Quit Pi Roam and open it again, then look: devices.sh status"
die() { echo "devices.sh: $*" >&2; exit 1; }

# Prints what's asked for by a word. Tailscale also prints warnings, so this reads only its JSON.
look() { python3 -I -c '
import json, subprocess, sys
ts, word, to, *ours = sys.argv[1:]
def ask(*words):
    ran = subprocess.run([ts, *words, "--json"], capture_output=True, text=True)
    if ran.returncode: sys.exit(1)
    return json.loads(ran.stdout or "{}")
if word in ("name", "owner", "certificates"):
    said = ask("status")
    if said["BackendState"] != "Running": sys.exit(1)
    me = said["Self"]
    print({"name": me["DNSName"].rstrip("."), "owner": "" if me.get("Tags") else said["User"][str(me["UserID"])]["LoginName"], "certificates": " ".join(said.get("CertDomains") or [])}[word])
else:
    name = ask("status")["Self"]["DNSName"].rstrip(".")
    said = ask("serve", "status")
    port = lambda at: at.rsplit(":", 1)[-1]
    web = said.get("Web") or {}
    public = {port(at) for at, yes in (said.get("AllowFunnel") or {}).items() if yes}
    is_ours = lambda at: web[at].get("Handlers") == {"/": {"Proxy": to}} and port(at) not in public
    there = {p for p in ours if p in public or p in (said.get("TCP") or {})} | {port(at) for at in web if port(at) in ours}
    here = {port(at) for at in web if port(at) in ours and is_ours(at)}
    foreign = {port(at) for at in web if port(at) in ours and not is_ours(at)}
    if word == "right": print(*[p for p in ours if p in here - foreign and f"{name}:{p}" in web])
    # What leads here and `off` leaves: after this Mac got another name, and where the owner has a path of their own at the same port.
    if word == "left": print(*[p for p in ours if any(port(at) == p and (at != f"{name}:{p}" or p in foreign) and {"Proxy": to} in (web[at].get("Handlers") or {}).values() for at in web)])
    if word == "taken": print(*[p for p in ours if p in there - (here - foreign)])
    if word == "others":
        left = {key: {at: each for at, each in part.items() if port(at) not in ours} if isinstance(part, dict) else part for key, part in said.items()}
        print(json.dumps({key: part for key, part in left.items() if part}, sort_keys=True))
' "$TS" "$1" "$TO" "${OURS[@]}"; }

# What's at the plugin's port, in PLUGIN. Nobody's name is on this request, so the plugin says 403 while other devices are on, and when they're off its port is shut.
# `mute`: something has the port open and says nothing, like a Pi Roam that hangs. So it isn't off.
PLUGIN=""
ask() {
  local code ended
  code=$(curl -q -s --noproxy '*' -o /dev/null --max-time 3 -w '%{http_code}' "$TO/")
  ended=$?
  case "$ended $code" in "0 403") PLUGIN=open ;; "0 "*) PLUGIN=other ;; "7 "*) PLUGIN=shut ;; *) PLUGIN=mute ;; esac
}
# Waits until the plugin is `open` or `shut`. Pi Roam follows the file, and now and then it misses a change. Something new in that folder makes it look again.
heard() {
  local from=$SECONDS n=0
  while :; do
    [ $((n % 5)) -ne 0 ] || { : >"$FILE.new"; rm -f "$FILE.new"; } 2>/dev/null
    n=$((n + 1))
    ask
    [ "$PLUGIN" != "$1" ] || return 0
    # Another program has the port, so the plugin is shut.
    [ "$PLUGIN" != other ] || { [ "$1" = shut ]; return; }
    [ $((SECONDS - from)) -lt "$WAIT" ] || return 1
    sleep 0.2
  done
}

# Where the addresses lead that are still in Tailscale.
lead() { case "$PLUGIN" in
  shut) echo "They lead to nothing" ;;
  other) echo "They lead to another program now" ;;
  open) echo "They still lead to Pi Roam" ;;
  *) echo "They may still lead to Pi Roam" ;;
esac; }

# Takes our addresses out of Tailscale, and says what stays.
unserve() {
  local before right after left p
  before=$(look others) || { echo "Tailscale isn't on, so its addresses are still in its settings. $(lead). Run this again when it's on: devices.sh off"; return; }
  right=$(look right) || { echo "$SILENT, so its addresses may still be in its settings. $(lead). Run this again: devices.sh off"; return; }
  for p in $right; do "$TS" serve --yes "--https=$p" off >/dev/null 2>&1; done
  after=$(look right) && left=$(look left) || { echo "$SILENT, so I can't tell whether its addresses are gone. $(lead). Run this again: devices.sh off"; return; }
  [ -z "$after" ] || echo "Tailscale still has $after. $(lead). Run this again: devices.sh off"
  [ -z "$left" ] || echo "Tailscale still has $left, under an older name of this Mac or beside something of yours. $(lead). See them: tailscale serve status"
  after=$(look others) || { echo "$SILENT, so I can't tell whether what else you share is as it was. Look at it: tailscale serve status"; return; }
  [ "$after" = "$before" ] || echo "Something else you share in Tailscale changed meanwhile. Look at it: tailscale serve status"
}

# Answers whether other devices are off now, and says so when they aren't. The plugin closes as soon as its file is gone, so that goes first: then nothing answers,
# whatever Tailscale does.
off() {
  local is_off=0
  rm -f "$FILE" || die "I couldn't delete $FILE, so other devices are still on"
  heard shut || { is_off=1; missed; }
  unserve
  return "$is_off"
}
missed() {
  if [ "$PLUGIN" = open ]; then echo "Pi Roam missed it, and still answers other devices. $DEAF"
  else echo "Pi Roam doesn't say anything, so I can't tell whether other devices are off. $DEAF"; fi
}

# Takes back what `on` did, and only then says how things stand.
undo() {
  trap '' INT TERM HUP
  exec 2>&3
  if off >&2; then die "$1, so other devices are off${2:+. $2}"; fi
  die "$1, and other devices may still get in${2:+. $2}"
}

on() {
  local name owner certificates roam taken right p said yes
  name=$(look name) || die "Tailscale isn't on"
  owner=$(look owner) || die "$SILENT. I changed nothing"
  [ -n "$owner" ] || die "this Mac is signed in to Tailscale with a tag and not as a person, so I can't tell whose devices may open it"
  certificates=$(look certificates) || die "$SILENT. I changed nothing"
  [ -n "$certificates" ] || die "Tailscale has no certificates yet. Turn on HTTPS Certificates in its admin page, under DNS"
  roam=$(python3 -I -c 'import json,sys; print(int(json.load(open(sys.argv[1]))["port"]))' "$PORT_FILE" 2>/dev/null) || die "I can't find Pi Roam's port in $PORT_FILE. Open Pi Roam once, then run this again"
  # No answer isn't the same as nothing in use: what's there would be replaced.
  taken=$(look taken) || die "$SILENT. I changed nothing"
  [ -z "$taken" ] || die "you use $taken in Tailscale for something else. I changed nothing"
  if [ "${1:-}" != --yes ]; then
    echo "I add twelve addresses to Tailscale on this Mac: 48440, 48445, and 48450 to 48459. Only your own devices get an answer there."
    echo "This Mac's name, $name, goes into a public list of certificates, and stays in it. Nobody reaches this Mac by it."
    read -r -p "Go on? [y/N] " yes
    [ "$yes" = y ] || die "I changed nothing"
  fi
  right=$(look right) || die "$SILENT. I changed nothing"
  # From here on, whatever stops this turns other devices off.
  trap 'undo "stopped"' INT TERM HUP
  # Shut first, also when they're on already: the plugin says 403 to an older owner's words too, and then nobody could tell which ones it goes by.
  rm -f "$FILE" && heard shut || undo "I couldn't turn off what was on before"
  # The plugin asks who it is. Another program doesn't, so no address may lead to one.
  free
  for p in "${OURS[@]}"; do
    [[ " $right " == *" $p "* ]] && continue
    said=$("$TS" serve --yes --bg "--https=$p" "$TO" 2>&1) || undo "Tailscale said no to $p" "It said: $(tail -1 <<<"$said")"
  done
  [ "$(look right)" = "${OURS[*]}" ] || undo "Tailscale doesn't have all twelve"
  mkdir -p "$(dirname "$FILE")" && (umask 077; python3 -I -c 'import json,sys; print(json.dumps({"host": sys.argv[1], "owner": sys.argv[2], "roam": int(sys.argv[3])}))' "$name" "$owner" "$roam" >"$FILE.new") && mv -f "$FILE.new" "$FILE" || undo "I couldn't write $FILE"
  heard open || { free; trap - INT TERM HUP; unheard; exit 1; }
  trap - INT TERM HUP
  echo "On. Open https://$name:48440 on your other devices. This Mac has to be awake, with Pi Roam open."
}

free() { [ "$PLUGIN" != other ] || undo "another program has port $HERE" "See which: lsof -nP -iTCP:$HERE"; }

# What `on` and `status` say when the plugin doesn't answer as it should.
unheard() { case "$PLUGIN" in
  shut) echo "On, but Pi Roam doesn't answer yet. Open it. Is it open already? $DEAF" ;;
  other) echo "On, but another program has port $HERE, and the addresses lead to it. Turn them off: devices.sh off. See which: lsof -nP -iTCP:$HERE" ;;
  *) echo "On, but Pi Roam doesn't say anything. $DEAF" ;;
esac; }

# Asks the plugin first: it can still be open when Tailscale isn't on.
status() {
  local name right left missing p
  ask
  if [ ! -e "$FILE" ]; then
    case "$PLUGIN" in open | mute) missed; return 1 ;; esac
    echo "Off."
    right=$(look right) && left=$(look left) || { echo "Tailscale isn't on or didn't answer, so I can't tell whether its addresses are gone. $(lead)"; return; }
    [ -z "$right" ] || echo "Tailscale still has $right. $(lead). Take them away: devices.sh off"
    [ -z "$left" ] || echo "Tailscale still has $left, under an older name of this Mac or beside something of yours. $(lead). See them: tailscale serve status"
    return
  fi
  name=$(look name) || { echo "On, but Tailscale isn't on"; return 1; }
  right=$(look right) || { echo "On, but $SILENT"; return 1; }
  missing=""
  for p in "${OURS[@]}"; do [[ " $right " == *" $p "* ]] || missing+=" $p"; done
  [ -z "$missing" ] || { echo "On, but Tailscale doesn't lead$missing here. Run: devices.sh on"; return 1; }
  [ "$PLUGIN" = open ] || { unheard; return 1; }
  echo "On: https://$name:48440"
}

command -v python3 >/dev/null || die "no python3"
case "${1:-status}" in
  on) on "${2:-}" ;;
  off) off || exit 1; echo "Off." ;;
  status) status ;;
  *) die "say on, off or status" ;;
esac
exit
}
