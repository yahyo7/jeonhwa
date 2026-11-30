#!/usr/bin/env bash
# Pull the latest main, rebuild, restart. Run on the server:  sudo bash /opt/jeonhwa/deploy/update.sh
set -euo pipefail
APP_DIR="/opt/jeonhwa"
APP_USER="${APP_USER:-ubuntu}"
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
BUILD_ENV=""
if [[ $MEM_MB -lt 3000 ]]; then BUILD_ENV="NODE_OPTIONS=--max-old-space-size=1536"; fi
sudo -u "$APP_USER" bash -lc "cd $APP_DIR && git pull --ff-only && pnpm install --frozen-lockfile && $BUILD_ENV pnpm build"
systemctl restart jeonhwa
sleep 3
systemctl --no-pager --lines=5 status jeonhwa
