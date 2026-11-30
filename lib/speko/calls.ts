// Following a call after dial: live turns via sessions.stream, then the post-call report.
// Reused by scripts now and by /api/events (M3) later.
import type { SessionStreamEvent } from "@spekoai/sdk";
import { speko } from "./client";

export type CallTurn = Extract<SessionStreamEvent, { type: "transcript" }>["turn"];

/** Iterate the live session until it ends (or `signal` aborts). */
export async function followCall(
  sessionId: string,
  handlers: { onTurn?: (t: CallTurn) => void; onStatus?: (s: string) => void; onEvent?: (type: string) => void },
  signal?: AbortSignal,
): Promise<CallTurn[]> {
  const turns: CallTurn[] = [];
  for await (const ev of speko().sessions.stream(sessionId, { signal })) {
    if (ev.type === "status") handlers.onStatus?.(ev.status);
    else if (ev.type === "event") handlers.onEvent?.(ev.event.event_type);
    else if (ev.type === "transcript") {
      turns.push(ev.turn);
      handlers.onTurn?.(ev.turn);
    } else if (ev.type === "end") break;
  }
  return turns;
}

export interface CallResult {
  outcome: string;
  summaryKo: string | null;
  custom: Record<string, unknown>;
  structured: Record<string, unknown>;
  criteria: Record<string, { result: string; rationale: string }>;
  recordingStatus: string | null;
  raw: unknown;
}

/**
 * The report lands ~10s after hangup. `calls.report(id)` 404s until then, but
 * `calls.get(id).report` fills in once analysis completes — poll that.
 */
export async function waitForReport(sessionId: string, timeoutMs = 60_000): Promise<CallResult | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const detail = (await speko().calls.get(sessionId)) as unknown as {
      report?: Record<string, unknown> | null;
      recording_status?: string | null;
    };
    const r = detail.report;
    if (r && (r.analysis_status === "completed" || r.analysis_status === "failed")) {
      return {
        outcome: String((r.custom_data as Record<string, unknown>)?.outcome ?? r.outcome ?? "unknown"),
        summaryKo: (r.summary as string) ?? null,
        custom: (r.custom_data as Record<string, unknown>) ?? {},
        structured: (r.structured_data as Record<string, unknown>) ?? {},
        criteria: (r.criteria_results as CallResult["criteria"]) ?? {},
        recordingStatus: detail.recording_status ?? null,
        raw: detail,
      };
    }
    await new Promise((res) => setTimeout(res, 3000));
  }
  return null;
}
