#!/usr/bin/env bash
# Our Dynamic installer for Linux servers (Ubuntu, Debian, Raspberry Pi OS, Proxmox VMs and most others).
#   sudo bash install.sh            # asks a few questions
#   sudo bash install.sh --yes      # uses the defaults
# Run it again any time to update: your data and photos are kept.
# Options: --yes  --dir /opt/our-dynamic  --tz America/Chicago  --no-https
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR=/opt/our-dynamic; YES=0; TZV=""; HTTPS=ask
while [ $# -gt 0 ]; do case "$1" in --yes|-y) YES=1;; --dir) DIR="$2"; shift;; --tz) TZV="$2"; shift;; --no-https) HTTPS=no;; --https) HTTPS=yes;; *) echo "Unknown option: $1"; exit 1;; esac; shift; done
say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }; ok() { printf '    \033[32m✓\033[0m %s\n' "$*"; }; warn() { printf '    \033[31m!\033[0m %s\n' "$*"; }
ask() { local a; if [ "$YES" = 1 ] || [ ! -t 0 ]; then echo "$2"; return; fi; read -r -p "    $1 [$2]: " a </dev/tty || true; echo "${a:-$2}"; }
yesno() { local a; a=$(ask "$1 (y/n)" "$2"); [[ "$a" =~ ^[Yy] ]]; }
[ "$(id -u)" = 0 ] || { echo "Please run with sudo:  sudo bash install.sh"; exit 1; }
[ -d "$HERE/server/our-dynamic" ] || { echo "Run this from inside the Our Dynamic folder (the one with the 'server' folder)."; exit 1; }
echo; echo "   Our Dynamic — private, on your own server"
say "Checking for Docker"
if ! command -v docker >/dev/null 2>&1; then
  if yesno "Docker isn't installed. Install it now from docker.com?" y; then curl -fsSL https://get.docker.com | sh; ok "Docker installed"; else echo "Our Dynamic needs Docker."; exit 1; fi
else ok "Docker is installed"; fi
systemctl enable --now docker >/dev/null 2>&1 || true
if [ -z "$TZV" ]; then TZV=$(ask "Time zone (used for reminders and the midnight reset)" "$(timedatectl show -p Timezone --value 2>/dev/null || echo UTC)"); fi
DIR=$(ask "Install folder" "$DIR")
say "Copying the app to $DIR"
mkdir -p "$DIR/server/our-dynamic" "$DIR/data"; chmod 700 "$DIR/data"
rm -rf "$DIR/server/our-dynamic"/*; cp -r "$HERE/server/our-dynamic/." "$DIR/server/our-dynamic/"
cp "$HERE/docker-compose.yml" "$DIR/docker-compose.yml"; printf 'OD_DIR=%s\nTZ=%s\n' "$DIR" "$TZV" > "$DIR/.env"
say "Starting it"
(cd "$DIR" && docker compose pull -q && docker compose up -d --remove-orphans && docker compose restart)
for i in $(seq 1 60); do curl -fsS http://127.0.0.1:8787/healthz >/dev/null 2>&1 && { ok "Our Dynamic is up"; break; }; sleep 2; done
TSNAME=""
if command -v tailscale >/dev/null 2>&1 && tailscale status >/dev/null 2>&1; then
  if [ "$HTTPS" = yes ] || { [ "$HTTPS" = ask ] && yesno "Tailscale is running here. Turn on the HTTPS address (needed for phone alerts and installing on iPhone)?" y; }; then
    tailscale serve --bg --https=8447 http://127.0.0.1:8787 >/dev/null 2>&1 && ok "HTTPS on port 8447" || warn "Couldn't turn on HTTPS. Enable HTTPS in the Tailscale admin console (DNS page), then run this again."
    TSNAME=$(tailscale status --json 2>/dev/null | grep -m1 '"DNSName"' | sed 's/.*"DNSName": *"\([^"]*\)\.".*/\1/')
  fi
fi
IP=$(hostname -I 2>/dev/null | awk '{print $1}')
say "All done!"
echo "    At home:   http://$IP:8787"
[ -n "$TSNAME" ] && echo "    Anywhere:  https://$TSNAME:8447   (use this one on your phones)"
echo; echo "    Open it together and go through the short setup. Your data: $DIR/data (back it up)."
