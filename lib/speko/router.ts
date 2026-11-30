// Raw-fetch client for the Speko Router (https://router.speko.dev).
// Shapes checked against router.speko.dev/openapi.json on 2026-11-30.
// Every call returns { data, route } so the UI can render a RouteCard.
import { randomUUID } from "node:crypto";
import { requireEnv, routerBase } from "../env";

export type RouteKind = "stt" | "llm" | "tts";
export type Objective = "latency" | "quality" | "balanced" | "cost";

export interface RouteInfo {
  kind: RouteKind;
  language: string | null;
  provider: string;
  model: string;
  region: string;
  latencyMs: number;
  requestId: string | null;
}

export interface Routed<T> {
  data: T;
  route: RouteInfo;
}

export class RouterError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly hint?: string,
    readonly requestId?: string,
    readonly retryable = false,
  ) {
    super(`Router ${status} ${code}: ${message}${hint ? ` (${hint})` : ""}`);
  }
}

interface BodyRoute {
  provider?: string;
  model?: string;
  region?: string;
}

const MAX_ATTEMPTS = 4;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One Router request with auth, Idempotency-Key, and backoff.
 * - 429 / `retryable`: same key (never admitted, so a retry can't double-bill).
 * - 503 `provider_unavailable`: the picked provider is down, and auto routing kept
 *   picking it on plain retries (M2: 4/4 attempts hit the same down provider). So the
 *   retry is a NEW request (new key) that adds that provider to `deny_providers`, or,
 *   if the error doesn't name it, moves to another objective so the ranking changes.
 */
const FALLBACK_OBJECTIVE: Record<string, Objective> = { balanced: "quality", latency: "balanced", quality: "balanced", cost: "balanced" };

async function routerRequest(
  path: string,
  init: { method: "GET" | "POST"; body?: BodyInit; json?: unknown },
): Promise<{ res: Response; latencyMs: number }> {
  const headers: Record<string, string> = { Authorization: `Bearer ${requireEnv("SPEKO_API_KEY")}` };
  if (init.method === "POST") headers["Idempotency-Key"] = randomUUID();
  let body = init.body;
  const json = init.json as { routing?: { mode?: string; objective?: string; deny_providers?: string[] } } | undefined;
  if (json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(json);
  }

  for (let attempt = 1; ; attempt++) {
    const started = performance.now();
    const res = await fetch(`${routerBase()}${path}`, { method: init.method, headers, body });
    const latencyMs = Math.round(performance.now() - started);
    if (res.ok) return { res, latencyMs };

    const err = await toRouterError(res);
    const providerDown = res.status === 503 && err.code === "provider_unavailable";
    const canRetry = (res.status === 429 || err.retryable || providerDown) && attempt < MAX_ATTEMPTS;
    if (!canRetry) throw err;
    if (providerDown && init.method === "POST") {
      headers["Idempotency-Key"] = randomUUID();
      if (json?.routing?.mode === "auto") {
        const failed = res.headers.get("Speko-Provider");
        if (failed) json.routing.deny_providers = [...new Set([...(json.routing.deny_providers ?? []), failed])];
        else json.routing.objective = FALLBACK_OBJECTIVE[json.routing.objective ?? "balanced"] ?? "quality";
        body = JSON.stringify(json);
        console.warn(`router: provider down, retrying with ${failed ? `deny ${failed}` : `objective ${json.routing.objective}`}`);
      }
    }
    const retryAfter = Number(res.headers.get("Retry-After"));
    const backoff = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** (attempt - 1);
    await sleep(backoff + Math.random() * 200);
  }
}

async function toRouterError(res: Response): Promise<RouterError> {
  const text = await res.text();
  try {
    const { error } = JSON.parse(text) as {
      error: { code: string; message: string; hint?: string; retryable?: boolean; request_id?: string };
    };
    return new RouterError(res.status, error.code, error.message, error.hint, error.request_id, !!error.retryable);
  } catch {
    return new RouterError(res.status, "http_error", text.slice(0, 300));
  }
}

/** Body `route` wins; Speko-* headers fill gaps (TTS has no JSON body at all). */
function buildRoute(
  kind: RouteKind,
  language: string | null,
  res: Response,
  latencyMs: number,
  bodyRoute?: BodyRoute,
): RouteInfo {
  const h = (name: string) => res.headers.get(name) ?? "";
  return {
    kind,
    language,
    provider: bodyRoute?.provider || h("Speko-Provider") || "unknown",
    model: bodyRoute?.model || h("Speko-Model") || "unknown",
    region: bodyRoute?.region || h("Speko-Region") || "unknown",
    latencyMs,
    requestId: res.headers.get("Speko-Request-ID"),
  };
}

// ─── Models ─────────────────────────────────────────────────────────

export interface RouterModel {
  id: string;
  provider: string;
  kind: string;
  regions?: string[];
  endpoint?: string;
  benchmark?: unknown;
}

/** GET /v1/models — `language` filters to models ranked for that language. */
export async function listModels(query: {
  kind?: RouteKind;
  language?: string;
  objective?: Objective;
}): Promise<RouterModel[]> {
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v) as [string, string][]);
  const { res } = await routerRequest(`/v1/models?${qs}`, { method: "GET" });
  const body = (await res.json()) as { models: RouterModel[] };
  return body.models;
}

// ─── STT ────────────────────────────────────────────────────────────

export interface Transcript {
  text: string;
  segments?: { start?: number; end?: number; text?: string }[];
}

/**
 * POST /v1/stt/transcriptions — multipart with exactly two parts, in order:
 * `request` (JSON) then `audio` (bytes). At launch the Router only accepts
 * WAV/PCM containers, so browser webm/opus must be converted first.
 */
export async function transcribe(
  audio: Uint8Array,
  opts: { language?: string; objective?: Objective } = {},
): Promise<Routed<Transcript>> {
  const request = {
    routing: { mode: "auto", objective: opts.objective ?? "quality" },
    ...(opts.language ? { language: opts.language } : {}),
  };
  const form = new FormData();
  form.append("request", new Blob([JSON.stringify(request)], { type: "application/json" }));
  form.append("audio", new Blob([audio as BlobPart], { type: "application/octet-stream" }), "audio.wav");

  const { res, latencyMs } = await routerRequest("/v1/stt/transcriptions", { method: "POST", body: form });
  const body = (await res.json()) as Transcript & { route: BodyRoute };
  return {
    data: { text: body.text, segments: body.segments },
    route: buildRoute("stt", opts.language ?? null, res, latencyMs, body.route),
  };
}

// ─── LLM ────────────────────────────────────────────────────────────

type OutputItem =
  | { type: "message"; role: "assistant"; content: { type: "text"; text: string }[] }
  | { type: "structured_json"; json: unknown }
  | { type: string };

/** POST /v1/llm/responses. Pass `schema` for structured JSON output. */
export async function respond<T = string>(opts: {
  system: string;
  user: string;
  schema?: { name: string; schema: object };
  objective?: Objective;
  maxOutputTokens?: number;
  temperature?: number;
}): Promise<Routed<T>> {
  const msg = (role: "system" | "user", text: string) => ({
    type: "message",
    role,
    content: [{ type: "text", text }],
  });
  const json = {
    routing: { mode: "auto", objective: opts.objective ?? "quality" },
    input: [msg("system", opts.system), msg("user", opts.user)],
    max_output_tokens: opts.maxOutputTokens ?? 800,
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    ...(opts.schema
      ? { response_format: { type: "json_schema", name: opts.schema.name, schema: opts.schema.schema, strict: true } }
      : {}),
  };
  const { res, latencyMs } = await routerRequest("/v1/llm/responses", { method: "POST", json });
  const body = (await res.json()) as { output: OutputItem[]; route: BodyRoute };

  let data: unknown;
  const structured = body.output.find((o) => o.type === "structured_json") as { json: unknown } | undefined;
  if (structured) data = structured.json;
  else {
    const text = body.output
      .filter((o): o is Extract<OutputItem, { type: "message" }> => o.type === "message" && "content" in o)
      .flatMap((o) => o.content.map((c) => c.text))
      .join("");
    data = opts.schema ? JSON.parse(text) : text;
  }
  return { data: data as T, route: buildRoute("llm", null, res, latencyMs, body.route) };
}

// ─── TTS ────────────────────────────────────────────────────────────

export const TTS_SAMPLE_RATE = 24_000;

/**
 * POST /v1/tts/speech → raw PCM s16le mono. The route only exists in the
 * Speko-* response headers because the body is a byte stream.
 */
export async function synthesize(
  text: string,
  opts: { language: string; objective?: Objective; voice?: string },
): Promise<Routed<{ pcm: Uint8Array; sampleRate: number }>> {
  const json = {
    routing: { mode: "auto", objective: opts.objective ?? "balanced" },
    input: text,
    language: opts.language,
    ...(opts.voice ? { voice: opts.voice } : {}),
    audio: { encoding: "pcm_s16le", sample_rate_hz: TTS_SAMPLE_RATE, channels: 1 },
  };
  const { res, latencyMs } = await routerRequest("/v1/tts/speech", { method: "POST", json });
  const pcm = new Uint8Array(await res.arrayBuffer());
  return {
    data: { pcm, sampleRate: TTS_SAMPLE_RATE },
    route: buildRoute("tts", opts.language, res, latencyMs),
  };
}
