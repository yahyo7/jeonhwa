#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 22.04/24.04 VM (Oracle Cloud Always Free, ARM or x86).
# Installs Node 24 + pnpm, ffmpeg, Caddy (automatic HTTPS), builds the app, runs it with systemd.
#
#   ssh ubuntu@<ip>
#   curl -fsSL https://raw.githubusercontent.com/yahyo7/jeonhwa/main/deploy/setup.sh -o setup.sh
#   sudo DOMAIN=<your-domain-or-blank> bash setup.sh
#
# Then put the app's env file at /opt/jeonhwa/.env.local (see .env.example; set TESTER_PASSCODE —
# calls are refused in production without it) and run: sudo systemctl restart jeonhwa
set -euo pipefail

REPO="${REPO:-https://github.com/yahyo7/jeonhwa.git}"
APP_DIR="/opt/jeonhwa"
APP_USER="${APP_USER:-ubuntu}"

if [[ $EUID -ne 0 ]]; then echo "run with sudo"; exit 1; fi

# Public IP → free hostname via sslip.io (Let's Encrypt can issue for it) unless DOMAIN is set.
PUBLIC_IP="$(curl -fsS https://api.ipify.org || true)"
DOMAIN="${DOMAIN:-${PUBLIC_IP//./-}.sslip.io}"
echo "▶ domain: $DOMAIN"

echo "▶ swap (small VMs like E2.1.Micro have 1 GB RAM; next build needs more)"
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [[ $MEM_MB -lt 3000 && ! -f /swapfile ]]; then
  fallocate -l 3G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "  added 3 GB swap (RAM: ${MEM_MB} MB)"
fi

echo "▶ packages"
apt-get update -y
apt-get install -y curl git ffmpeg ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https iptables-persistent

echo "▶ Node 24 + pnpm"
if ! command -v node >/dev/null || [[ "$(node -v)" != v24* ]]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
corepack enable
corepack prepare pnpm@10 --activate

echo "▶ Caddy"
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo "▶ firewall: open 80/443 (Oracle's Ubuntu images REJECT everything but 22 in iptables)"
for port in 80 443; do
  iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp -m state --state NEW --dport "$port" -j ACCEPT
done
netfilter-persistent save

echo "▶ app"
if [[ ! -d "$APP_DIR/.git" ]]; then
  git clone "$REPO" "$APP_DIR"
fi
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
# Cap Node's heap on small VMs so the build uses swap instead of being OOM-killed.
BUILD_ENV=""
[[ $MEM_MB -lt 3000 ]] && BUILD_ENV="NODE_OPTIONS=--max-old-space-size=1536"
sudo -u "$APP_USER" bash -lc "cd $APP_DIR && git pull --ff-only && pnpm install --frozen-lockfile && $BUILD_ENV pnpm build"

echo "▶ systemd service"
cat > /etc/systemd/system/jeonhwa.service <<EOF
[Unit]
Description=Jeonhwa (Next.js)
After=network-online.target
Wants=network-online.target

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=HOSTNAME=127.0.0.1
ExecStart=$(command -v pnpm) start
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable jeonhwa

echo "▶ Caddy → https://$DOMAIN"
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	# flush_interval -1: stream Server-Sent Events (live subtitles) without buffering.
	reverse_proxy 127.0.0.1:3000 {
		flush_interval -1
	}
}
EOF
systemctl reload caddy || systemctl restart caddy

if [[ -f "$APP_DIR/.env.local" ]]; then
  systemctl restart jeonhwa
  echo "✓ running: https://$DOMAIN"
else
  echo "✓ installed. Next: create $APP_DIR/.env.local, then: sudo systemctl restart jeonhwa"
  echo "  URL will be: https://$DOMAIN"
fi
