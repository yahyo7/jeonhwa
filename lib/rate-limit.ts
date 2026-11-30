// Tiny in-memory sliding-window rate limit (single server, demo scale).
// Every /api/intake request spends Speko credits (STT + LLM + TTS), so a public URL needs a cap.

const g = globalThis as typeof globalThis & { __jeonhwaHits?: Map<string, number[]> };
const hits = (g.__jeonhwaHits ??= new Map<string, number[]>());

/** True if `key` may make another request: at most `max` per `windowMs`. Records the hit when allowed. */
export function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

/** Client IP behind the reverse proxy (Caddy sets X-Forwarded-For). */
export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
}
