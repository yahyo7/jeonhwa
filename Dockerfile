# Jeonhwa — single long-running Next.js server (calls are tracked in memory; the live
# subtitle stream stays open for the whole call), so one container, one replica.
FROM node:24-bookworm-slim

# ffmpeg: measures the replay subtitle offset per recording (falls back to 0.8s without it).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

ENV NODE_ENV=production
# Railway injects PORT; next start reads it. Replays, recordings and call logs live in
# /app/.data — mount a volume there so they survive redeploys.
EXPOSE 3000
CMD ["pnpm", "start"]
