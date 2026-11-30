// Events streamed to the browser over SSE (/api/events/[callId]). Shared by server + client.

export interface RouteCardData {
  kind: "stt" | "llm" | "tts";
  language: string | null;
  provider: string;
  model: string;
  region: string;
  latencyMs: number | null;
  requestId: string | null;
  /** Who used it: the user-side app, or the phone agent on the call. */
  label?: "agent" | "translate" | "summary";
}

export interface CallResultData {
  outcome: string;
  confirmedDatetime: string;
  confirmedName: string;
  thingsToBring: string;
  alternative: string;
  summaryEn: string;
  /** Spoken summary (WAV), if TTS succeeded. */
  audioWavBase64: string | null;
}

export type CallStatus = "dialing" | "ringing" | "in_call" | "ended" | "failed";

export type CallEvent =
  | { type: "status"; status: CallStatus; detail?: string }
  | { type: "turn"; index: number; speaker: "agent" | "business"; ko: string; at: string }
  | { type: "translation"; index: number; en: string }
  | { type: "route"; route: RouteCardData }
  | { type: "result"; result: CallResultData }
  | { type: "error"; message: string };
