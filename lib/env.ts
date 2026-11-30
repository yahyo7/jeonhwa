// Server-only env access. Read lazily so scripts can load .env.local first.

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing env ${name} — set it in .env.local`);
  return value;
}

export function optionalEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export const routerBase = () => optionalEnv("SPEKO_ROUTER") ?? "https://router.speko.dev";

/** SDK paths already include /v1, so strip it from SPEKO_API_BASE. */
export const apiBase = () =>
  (optionalEnv("SPEKO_API_BASE") ?? "https://api.speko.dev").replace(/\/v1\/?$/, "");
