"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CallEvent, CallResultData, CallStatus, RouteCardData } from "@/lib/call-events";
import { RouteCards } from "./route-cards";

interface Line {
  index: number;
  speaker: "agent" | "business";
  ko: string;
  en?: string;
}

const STATUS_TEXT: Record<CallStatus, string> = {
  dialing: "Dialing…",
  ringing: "Ringing…",
  in_call: "On the call",
  ended: "Call ended · writing your summary…",
  failed: "Call failed",
};

const OUTCOME: Record<string, { label: string; tone: "good" | "warn" | "bad" }> = {
  booked: { label: "Booked", tone: "good" },
  not_available: { label: "Not available", tone: "warn" },
  needs_customer_action: { label: "Action needed", tone: "warn" },
  refused: { label: "They declined", tone: "bad" },
  no_answer: { label: "No answer", tone: "bad" },
  incomplete: { label: "Not finished", tone: "warn" },
};

export function CallView({ callId, businessName, priorRoutes }: { callId: string; businessName: string; priorRoutes: RouteCardData[] }) {
  const [status, setStatus] = useState<CallStatus>("dialing");
  const [lines, setLines] = useState<Map<number, Line>>(new Map());
  const [routes, setRoutes] = useState<RouteCardData[]>(priorRoutes);
  const [result, setResult] = useState<CallResultData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0); // set by the timer effect; render stays pure
  const bottom = useRef<HTMLDivElement | null>(null);
  const played = useRef(false);

  useEffect(() => {
    const es = new EventSource(`/api/events/${callId}`);
    es.onmessage = (msg) => {
      const e = JSON.parse(msg.data) as CallEvent;
      switch (e.type) {
        case "status":
          setStatus(e.status);
          if (e.status === "in_call") setStartedAt((s) => s ?? Date.now());
          break;
        case "turn":
          setLines((prev) => new Map(prev).set(e.index, { ...prev.get(e.index), index: e.index, speaker: e.speaker, ko: e.ko }));
          break;
        case "translation":
          setLines((prev) => {
            const cur = prev.get(e.index);
            return cur ? new Map(prev).set(e.index, { ...cur, en: e.en }) : prev;
          });
          break;
        case "route":
          setRoutes((prev) => [...prev, e.route]);
          break;
        case "result":
          setResult(e.result);
          es.close();
          break;
        case "error":
          setError(e.message);
          es.close();
          break;
      }
    };
    return () => es.close();
  }, [callId]);

  // Call timer.
  useEffect(() => {
    if (status !== "in_call") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [status]);

  // Keep the newest subtitle in view.
  useEffect(() => {
    // Block body on purpose: newer Chrome returns a value from scrollIntoView, and React
    // treats any returned value as a cleanup function ("destroy is not a function").
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [lines]);

  // Speak the summary once.
  useEffect(() => {
    if (result?.audioWavBase64 && !played.current) {
      played.current = true;
      void new Audio(`data:audio/wav;base64,${result.audioWavBase64}`).play().catch(() => {});
    }
  }, [result]);

  const ordered = useMemo(() => [...lines.values()].sort((a, b) => a.index - b.index), [lines]);
  const elapsed = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  const live = status === "dialing" || status === "ringing" || status === "in_call";

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between rounded-xl border border-white/10 bg-neutral-900 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden
            className={`size-2.5 rounded-full ${live ? "animate-pulse bg-emerald-400" : status === "failed" ? "bg-rose-400" : "bg-neutral-500"}`}
          />
          <div>
            <p className="text-sm font-medium">{result ? "Call ended" : STATUS_TEXT[status]}</p>
            <p lang="ko" className="text-xs text-neutral-500">
              {businessName}
            </p>
          </div>
        </div>
        {status === "in_call" ? (
          <span className="font-mono text-sm tabular-nums text-neutral-400">
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
          </span>
        ) : null}
      </div>

      {ordered.length ? (
        <ol className="flex flex-col gap-3" aria-live="polite">
          {ordered.map((l) => (
            <li
              key={l.index}
              className={`animate-[fadeIn_250ms_ease-out] rounded-xl px-4 py-3 ${
                l.speaker === "agent" ? "bg-white/5" : "border border-white/10"
              }`}
            >
              <p className="mb-1 text-[11px] uppercase tracking-wide text-neutral-500">
                {l.speaker === "agent" ? "AI agent" : "Business"}
              </p>
              <p lang="ko" className="text-[19px] font-medium leading-snug text-neutral-50">
                {l.ko}
              </p>
              <p className={`mt-1 text-[15px] leading-snug ${l.en ? "text-neutral-400" : "text-neutral-600"}`}>
                {l.en ?? "Translating…"}
              </p>
            </li>
          ))}
        </ol>
      ) : live ? (
        <p className="text-center text-sm text-neutral-500">Subtitles appear here as they talk.</p>
      ) : null}
      <div ref={bottom} />

      {error ? (
        <div className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-rose-200">{error}</div>
      ) : null}

      {result ? <ResultCard result={result} /> : null}

      <RouteCards routes={routes} />
    </section>
  );
}

export function ResultCard({ result }: { result: CallResultData }) {
  const o = OUTCOME[result.outcome] ?? { label: result.outcome, tone: "warn" as const };
  const tone =
    o.tone === "good"
      ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-100"
      : o.tone === "bad"
        ? "border-rose-400/30 bg-rose-400/10 text-rose-100"
        : "border-amber-400/30 bg-amber-400/10 text-amber-100";
  const when = result.confirmedDatetime ? formatWhen(result.confirmedDatetime) : null;
  return (
    <div className="flex flex-col gap-3">
      <div className={`rounded-2xl border p-5 ${tone}`}>
        <p className="text-xl font-semibold">{o.label}</p>
        {when ? <p className="mt-1 text-base">{when}</p> : null}
        {result.confirmedName ? <p className="text-sm opacity-80">Under: {result.confirmedName}</p> : null}
      </div>
      <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-neutral-900 p-5 text-sm">
        <p className="text-[15px] leading-relaxed text-neutral-200">{result.summaryEn}</p>
        {result.thingsToBring ? (
          <p>
            <span className="text-neutral-500">Bring: </span>
            {result.thingsToBring}
          </p>
        ) : null}
        {result.alternative ? (
          <p>
            <span className="text-neutral-500">Alternative: </span>
            {result.alternative}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** "2026-12-05 10:30" → "Sat, Dec 5 · 10:30 AM" */
function formatWhen(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(v);
  if (!m) return v;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 12), Number(m[5] ?? 0));
  const day = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  return m[4] ? `${day} · ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : day;
}
