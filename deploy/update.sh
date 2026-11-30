#!/usr/bin/env bash
# Pull the latest main, rebuild, restart. Run on the server:  sudo bash /opt/jeonhwa/deploy/update.sh
set -euo pipefail
APP_DIR="/opt/jeonhwa"
APP_USER="${APP_USER:-ubuntu}"
sudo -u "$APP_USER" bash -lc "cd $APP_DIR && git pull --ff-only && pnpm install --frozen-lockfile && pnpm build"
systemctl restart jeonhwa
sleep 3
systemctl --no-pager --lines=5 status jeonhwa
