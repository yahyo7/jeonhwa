"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { startRecording, type Recording } from "@/lib/client/recorder";
import type { RouteInfo } from "@/lib/speko/router";
import { RouteCards } from "./route-cards";

type TaskResult = {
  kind: "task";
  taskId: string;
  transcript: string;
  business: { nameEn: string; nameKo: string; category: string; area: string };
  request: string;
  customerName: string;
  dateEn: string | null;
  timesEn: string[];
  partySize: number | null;
  goalKo: string;
  confirmationEn: string;
  audioWavBase64: string;
  routes: RouteInfo[];
};
type ClarifyResult = { kind: "clarify"; transcript: string; question: string; audioWavBase64: string; routes: RouteInfo[] };
type ErrorResult = { kind: "error"; error: string; transcript?: string; routes: RouteInfo[] };
type IntakeResult = TaskResult | ClarifyResult | ErrorResult;

type Phase = "idle" | "recording" | "working" | "done";

export function IntakeApp() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [result, setResult] = useState<IntakeResult | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const rec = useRef<Recording | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  // Mic level + timer while recording.
  useEffect(() => {
    if (phase !== "recording") return;
    const started = Date.now();
    let frame = 0;
    const tick = () => {
      setLevel(rec.current?.level() ?? 0);
      setElapsed(Math.floor((Date.now() - started) / 1000));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  const play = useCallback((b64: string) => {
    audio.current?.pause();
    audio.current = new Audio(`data:audio/wav;base64,${b64}`);
    void audio.current.play().catch(() => {});
  }, []);

  const submit = useCallback(
    async (body: BodyInit, json: boolean) => {
      setPhase("working");
      setResult(null);
      try {
        const res = await fetch("/api/intake", {
          method: "POST",
          body,
          headers: json ? { "content-type": "application/json" } : undefined,
        });
        const data = (await res.json()) as IntakeResult;
        setResult(data);
        if (data.kind !== "error") play(data.audioWavBase64);
      } catch {
        setResult({ kind: "error", error: "Couldn't reach the server. Check your connection.", routes: [] });
      }
      setPhase("done");
    },
    [play],
  );

  const toggleMic = useCallback(async () => {
    setMicError(null);
    if (phase === "recording") {
      const r = rec.current;
      rec.current = null;
      if (!r) return;
      try {
        const wav = await r.stop();
        const form = new FormData();
        form.append("audio", wav, "request.wav");
        await submit(form, false);
      } catch {
        setPhase("idle");
        setMicError("Couldn't process that recording. Try again.");
      }
      return;
    }
    try {
      audio.current?.pause();
      rec.current = await startRecording();
      setResult(null);
      setPhase("recording");
    } catch {
      setMicError("Microphone blocked. Allow mic access in your browser, or type your request below.");
    }
  }, [phase, submit]);

  const sendTyped = useCallback(() => {
    if (!typed.trim() || phase === "working" || phase === "recording") return;
    void submit(JSON.stringify({ text: typed.trim() }), true);
  }, [typed, phase, submit]);

  const routes = result?.routes ?? [];
  const transcript = result?.transcript;
  const recording = phase === "recording";

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-5 pb-10 pt-8">
      <header className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold tracking-tight">
          Jeonhwa <span className="font-normal text-neutral-400">전화</span>
        </h1>
        <span className="text-xs text-neutral-500">Calls Korea for you, in Korean</span>
      </header>

      <section className="flex flex-col items-center gap-4 pt-4">
        <button
          type="button"
          onClick={toggleMic}
          disabled={phase === "working"}
          aria-label={recording ? "Stop recording" : "Start recording"}
          className={`relative flex size-28 items-center justify-center rounded-full transition-colors ${
            recording ? "bg-rose-500 text-white" : "bg-white text-neutral-950 hover:bg-neutral-200"
          } disabled:opacity-40`}
        >
          {recording ? (
            <span
              aria-hidden
              className="absolute inset-0 rounded-full border-2 border-rose-400"
              style={{ transform: `scale(${1 + level * 0.35})`, transition: "transform 80ms linear" }}
            />
          ) : null}
          <MicIcon />
        </button>
        <p className="h-5 text-sm text-neutral-400" aria-live="polite">
          {recording
            ? `Listening… 0:${String(elapsed).padStart(2, "0")} · tap to finish`
            : phase === "working"
              ? "Understanding your request…"
              : "Tap and tell me who to call and why"}
        </p>
        {micError ? <p className="text-center text-sm text-rose-400">{micError}</p> : null}
      </section>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          sendTyped();
        }}
      >
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Book a dermatologist for Saturday morning"
          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm placeholder:text-neutral-600 focus:border-white/30 focus:outline-none"
        />
        <button
          type="submit"
          className="rounded-lg border border-white/15 px-3 py-2 text-sm text-neutral-200 hover:bg-white/10"
        >
          Send
        </button>
      </form>

      {transcript ? (
        <p className="rounded-xl bg-white/5 px-4 py-3 text-[15px] leading-relaxed text-neutral-200">“{transcript}”</p>
      ) : null}

      {result?.kind === "task" ? <TaskCard task={result} onReplay={() => play(result.audioWavBase64)} /> : null}

      {result?.kind === "clarify" ? (
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-amber-100">
          {result.question}
        </div>
      ) : null}

      {result?.kind === "error" ? (
        <div className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-rose-200">{result.error}</div>
      ) : null}

      <RouteCards routes={routes} />
    </main>
  );
}

function TaskCard({ task, onReplay }: { task: TaskResult; onReplay: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const when = [task.dateEn, task.timesEn.length ? task.timesEn.join(" · ") : null].filter(Boolean).join(" — ");
  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-white/10 bg-neutral-900 p-5">
      <div>
        <p className="text-lg font-semibold">{task.business.nameKo}</p>
        <p className="text-sm text-neutral-400">
          {task.business.nameEn} · {task.business.area}
        </p>
      </div>
      <dl className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-2 text-sm">
        <dt className="text-neutral-500">Request</dt>
        <dd>{task.request}</dd>
        <dt className="text-neutral-500">When</dt>
        <dd>{when || "Earliest available"}</dd>
        {task.partySize ? (
          <>
            <dt className="text-neutral-500">People</dt>
            <dd>{task.partySize}</dd>
          </>
        ) : null}
        <dt className="text-neutral-500">Name</dt>
        <dd>{task.customerName}</dd>
        <dt className="text-neutral-500">Agent goal</dt>
        <dd lang="ko" className="text-neutral-300">
          {task.goalKo}
        </dd>
      </dl>
      <button type="button" onClick={onReplay} className="flex items-start gap-2 text-left text-sm text-neutral-300">
        <span aria-hidden className="mt-0.5">▶</span>
        <span>{task.confirmationEn}</span>
      </button>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setNote("Calling is wired up in the next milestone (M3).")}
          className="flex-1 rounded-lg bg-white py-2.5 text-sm font-semibold text-neutral-950 hover:bg-neutral-200"
        >
          Call now
        </button>
      </div>
      {note ? <p className="text-xs text-neutral-500">{note}</p> : null}
    </div>
  );
}

function MicIcon() {
  return (
    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}
