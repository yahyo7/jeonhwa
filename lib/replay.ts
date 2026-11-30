// Replay data for /replay/[sessionId]: recording + time-synced Korean/English lines + route cards.
// Built once per call from Speko (transcript, events, report, recording), then cached in .data/replays.
//
// Timing (verified on a real call in M4): the recording starts at the call's first
// `egress_updated` event, and speech lands ~0.8s later than the transcript timestamps
// say. We measure that offset per call (first speech onset in the audio vs the first
// agent turn) with ffmpeg when available, else fall back to 0.8s.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { CallEvent, CallResultData, RouteCardData } from "./call-events";
import { demoUserLanguage, USER_LANGUAGES } from "./languages";
import { speko } from "./speko/client";
import { respond } from "./speko/router";

const run = promisify(execFile);
const CACHE_DIR = ".data/replays";
const LOG_DIR = ".data/calls";
// Not public/: a production Next server doesn't serve files added there after the build.
const AUDIO_DIR = ".data/recordings";

export function recordingPath(sessionId: string): string | null {
  return SESSION_ID.test(sessionId) ? path.join(AUDIO_DIR, `${sessionId}.ogg`) : null;
}
const DEFAULT_OFFSET_S = 0.8;

export interface ReplayLine {
  index: number;
  speaker: "agent" | "business";
  ko: string;
  en: string;
  start: number; // seconds into the recording
  end: number;
}

export interface ReplayData {
  sessionId: string;
  audioUrl: string;
  durationS: number;
  businessName: string;
  request: string | null;
  lines: ReplayLine[];
  /** Route cards with the moment (seconds) they should appear. */
  routes: { at: number; route: RouteCardData }[];
  result: CallResultData | null;
  offsetS: number;
}

/** What the live runner saves at the end of a call (see call-runner.ts). */
export interface SavedCallLog {
  sessionId: string;
  businessName: string;
  request: string;
  intakeRoutes: RouteCardData[];
  events: CallEvent[];
}

export async function saveCallLog(log: SavedCallLog): Promise<void> {
  await mkdir(LOG_DIR, { recursive: true });
  await writeFile(path.join(LOG_DIR, `${log.sessionId}.json`), JSON.stringify(log, null, 2));
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

const SESSION_ID = /^[0-9a-f-]{36}$/i;

export async function getReplay(sessionId: string, opts: { rebuild?: boolean } = {}): Promise<ReplayData> {
  if (!SESSION_ID.test(sessionId)) throw new Error("Not a call id");
  const cacheFile = path.join(CACHE_DIR, `${sessionId}.json`);
  if (!opts.rebuild) {
    const cached = await readJson<ReplayData>(cacheFile);
    if (cached) return cached;
  }
  const data = await buildReplay(sessionId);
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(cacheFile, JSON.stringify(data, null, 2));
  return data;
}

type Entry = { index: number; source: string; text: string; startedAt: string; endedAt: string | null };
/** calls.get() transcript entries are snake_case; the live stream's are camelCase. Accept both. */
type RawEntry = Partial<Entry> & { started_at?: string; ended_at?: string | null };
const normalizeEntry = (e: RawEntry): Entry => ({
  index: Number(e.index),
  source: String(e.source),
  text: String(e.text ?? ""),
  startedAt: e.startedAt ?? e.started_at ?? "",
  endedAt: e.endedAt ?? e.ended_at ?? null,
});

async function buildReplay(sessionId: string): Promise<ReplayData> {
  const client = speko();
  const detail = (await client.calls.get(sessionId)) as unknown as {
    transcript?: { entries: RawEntry[] };
    report?: { custom_data?: Record<string, string>; outcome?: string; structured_data?: Record<string, string> };
    recording_status?: string;
  };
  if (detail.recording_status !== "ready") throw new Error("The recording isn't ready yet. Try again in a minute.");

  // 1. Recording → public/recordings (Speko's signed URL expires; keep our own copy).
  await mkdir(AUDIO_DIR, { recursive: true });
  const audioFile = path.join(AUDIO_DIR, `${sessionId}.ogg`);
  if (!existsSync(audioFile)) {
    const { url } = await client.calls.recording(sessionId);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`recording download failed (${res.status})`);
    await writeFile(audioFile, new Uint8Array(await res.arrayBuffer()));
  }

  // 2. Recording start = first egress_updated event.
  const { events } = (await client.calls.events(sessionId)) as unknown as {
    events: { event_type: string; created_at?: string; createdAt?: string }[];
  };
  const egress = events.find((e) => e.event_type === "egress_updated") ?? events.find((e) => e.event_type === "egress_started");
  const egressAt = egress ? Date.parse(egress.created_at ?? egress.createdAt ?? "") : NaN;

  const entries = (detail.transcript?.entries ?? []).map(normalizeEntry).filter(
    (e) => (e.source === "agent" || e.source === "user") && e.text.trim() && e.text.trim() !== "Ended the call",
  );
  if (!entries.length || Number.isNaN(egressAt)) throw new Error("This call has no transcript to replay.");

  const firstAgent = entries.find((e) => e.source === "agent") ?? entries[0];
  const predicted = (Date.parse(firstAgent.startedAt) - egressAt) / 1000;
  const onset = await firstSpeechOnset(audioFile);
  const measured = onset != null ? onset - predicted : null;
  const offsetS = measured != null && Math.abs(measured) < 3 ? measured : DEFAULT_OFFSET_S;
  const at = (iso: string) => Math.max(0, (Date.parse(iso) - egressAt) / 1000 + offsetS);

  // 3. English lines: reuse the live subtitles if this call was placed from the app, else translate now.
  const log = await readJson<SavedCallLog>(path.join(LOG_DIR, `${sessionId}.json`));
  const liveEn = new Map<number, string>();
  for (const e of log?.events ?? []) if (e.type === "translation") liveEn.set(e.index, e.en);
  const missing = entries.filter((e) => !liveEn.has(e.index));
  if (missing.length) for (const [i, en] of await translateAll(missing)) liveEn.set(i, en);

  const lines: ReplayLine[] = entries.map((e) => ({
    index: e.index,
    speaker: e.source === "agent" ? "agent" : "business",
    ko: e.text,
    en: liveEn.get(e.index) ?? "",
    start: round(at(e.startedAt)),
    end: round(e.endedAt ? at(e.endedAt) : at(e.startedAt) + 2),
  }));

  // 4. Route cards, each pinned to the moment it happened.
  const routes: ReplayData["routes"] = [];
  for (const r of log?.intakeRoutes ?? []) routes.push({ at: 0, route: r });
  const liveRoutes = (log?.events ?? []).filter((e): e is Extract<CallEvent, { type: "route" }> => e.type === "route");
  const agentRoute = liveRoutes.find((e) => e.route.label === "agent")?.route;
  const firstLine = lines[0]?.start ?? 0;
  if (agentRoute) routes.push({ at: firstLine, route: agentRoute });
  for (const e of liveRoutes.filter((e) => e.route.label === "translate")) routes.push({ at: firstLine + 1.5, route: e.route });
  const lastEnd = lines.at(-1)?.end ?? 0;
  for (const e of liveRoutes.filter((e) => e.route.label === "summary")) routes.push({ at: lastEnd + 0.5, route: e.route });

  // 5. Result: prefer the live result (has the spoken summary), else the report's extraction.
  const liveResult = (log?.events ?? []).find((e): e is Extract<CallEvent, { type: "result" }> => e.type === "result")?.result;
  const c = detail.report?.custom_data ?? {};
  const result: CallResultData | null =
    liveResult ??
    (c.outcome || detail.report?.outcome
      ? {
          outcome: c.outcome ?? detail.report?.outcome ?? "unknown",
          confirmedDatetime: c.confirmed_datetime ?? "",
          confirmedName: c.confirmed_name ?? "",
          thingsToBring: c.things_to_bring_en ?? "",
          alternative: c.alternative_en ?? "",
          summaryEn: c.summary_en ?? "",
          audioWavBase64: null,
        }
      : null);

  const durationS = await audioDuration(audioFile);
  return {
    sessionId,
    audioUrl: `/api/recordings/${sessionId}`,
    durationS: durationS ?? lastEnd + 2,
    businessName: log?.businessName ?? detail.report?.structured_data?.businessName ?? "",
    request: log?.request ?? null,
    lines,
    routes,
    result,
    offsetS: round(offsetS),
  };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** First non-silent moment in the recording (seconds), or null if ffmpeg isn't available. */
async function firstSpeechOnset(file: string): Promise<number | null> {
  try {
    const { stderr } = await run("ffmpeg", [
      "-hide_banner", "-i", file, "-af", "pan=mono|c0=0.5*c0+0.5*c1,silencedetect=noise=-35dB:d=0.6", "-f", "null", "-",
    ]);
    const m = /silence_start: 0(?:\.0+)?\s[\s\S]*?silence_end: ([\d.]+)/.exec(stderr);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

async function audioDuration(file: string): Promise<number | null> {
  try {
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
    const n = Number(stdout.trim());
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/** One LLM call for every line that has no live subtitle yet. */
async function translateAll(entries: Entry[]): Promise<Map<number, string>> {
  const lang = demoUserLanguage();
  const script = entries.map((e) => `[${e.index}] ${e.source === "agent" ? "AI" : "Business"}: ${e.text}`).join("\n");
  const { data } = await respond<{ lines: { index: number; en: string }[] }>({
    system:
      `Translate each Korean phone-call line into ${USER_LANGUAGES[lang].translateTo} subtitles. Short, natural, spoken. ` +
      "Keep names. 외국인등록증 = ARC, 초진 = first visit, 카카오톡 = KakaoTalk. Return every index.",
    user: script,
    schema: {
      name: "subtitles",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["lines"],
        properties: {
          lines: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["index", "en"],
              properties: { index: { type: "integer" }, en: { type: "string" } },
            },
          },
        },
      },
    },
    objective: "quality",
    maxOutputTokens: 3000,
  });
  return new Map(data.lines.map((l) => [l.index, l.en]));
}
